import i18n from "@/i18n/config";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import { Employee, EmployeeFormData, employeeToFormData } from "@/types/employee";
import { employeeApi, ImportEmployeesResult } from "@/services/employeeApi";
import { ApiError } from "@/lib/apiClient";
import type { Credential } from "@/components/CredentialsDialog";

export const useEmployees = () => {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [credentials, setCredentials] = useState<Credential[]>([]); // 剛產生、尚未關閉的臨時密碼

  // 初始載入員工資料
  useEffect(() => {
    loadEmployees();
  }, []);

  const loadEmployees = async (silent = false) => {
    try {
      if (silent !== true) setLoading(true);
      console.log('Loading employees...');
      const data = await employeeApi.getEmployees();
      console.log('Employees loaded:', data);
      setEmployees(data);
    } catch (error) {
      console.error('Failed to load employees:', error);
      toast.error(i18n.t("toast:employeesLoadFailed"), {
        description: i18n.t("toast:networkHint"),
      });
    } finally {
      setLoading(false);
    }
  };

  const addEmployee = async (employeeData: EmployeeFormData) => {
    try {
      console.log('Adding employee with data:', employeeData);
      
      // 檢查必填欄位
      if (!employeeData.name || !employeeData.employeeId || !employeeData.department || 
          !employeeData.position || !employeeData.email || !employeeData.joinDate) {
        toast.error(i18n.t("toast:addFailed"), {
          description: i18n.t("toast:requiredFields"),
        });
        return;
      }

      const result = await employeeApi.createEmployee(employeeData);
      await loadEmployees(); // 重新載入資料
      toast.success(i18n.t("toast:employeeAdded"), {
        description: i18n.t("toast:employeeAddedDetail", { name: employeeData.name, id: employeeData.employeeId }),
      });
      if (result.temporaryPassword) {
        setCredentials([{ employeeId: employeeData.employeeId, name: employeeData.name, username: employeeData.email, password: result.temporaryPassword }]);
      }
    } catch (error) {
      console.error('Failed to create employee:', error);
      toast.error(i18n.t("toast:employeeAddFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  const updateEmployee = async (employeeData: EmployeeFormData) => {
    try {
      await employeeApi.updateEmployee(employeeData.id, employeeData);
      await loadEmployees(); // 重新載入資料
      toast.success(i18n.t("toast:updated"), {
        description: i18n.t("toast:employeeUpdatedDetail", { name: employeeData.name, id: employeeData.employeeId }),
      });
    } catch (error) {
      console.error('Failed to update employee:', error);
      toast.error(i18n.t("toast:employeeUpdateFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  const deleteEmployee = async (employeeId: number) => {
    const employee = employees.find(emp => emp.id === employeeId);
    if (!employee) return;

    try {
      await employeeApi.deleteEmployee(employeeId);
      await loadEmployees(); // 重新載入資料
      toast.success(i18n.t("toast:deleted"), {
        description: i18n.t("toast:employeeDeletedDetail", { name: employee.name, id: employee.employeeId }),
      });
    } catch (error) {
      console.error('Failed to delete employee:', error);
      toast.error(i18n.t("toast:employeeDeleteFailed"), {
        description: error instanceof ApiError ? error.message : i18n.t("toast:networkHint"),
        duration: 12000,
      });
    }
  };

  const terminateEmployee = async (employeeId: number, terminationData: { terminationDate: string; terminationReason: string }) => {
    const employee = employees.find(emp => emp.id === employeeId);
    if (!employee) return;

    try {
      await employeeApi.terminateEmployee(employeeId, terminationData);
      await loadEmployees(); // 重新載入資料
      toast.success(i18n.t("toast:statusUpdated"), {
        description: i18n.t("toast:employeeTerminatedDetail", { name: employee.name, id: employee.employeeId }),
      });
    } catch (error) {
      console.error('Failed to terminate employee:', error);
      toast.error(i18n.t("toast:employeeStatusFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  const resetPassword = async (employeeId: number) => {
    const employee = employees.find(emp => emp.id === employeeId);
    if (!employee) return;

    try {
      const result = await employeeApi.resetPassword(employeeId);
      setCredentials([{ employeeId: employee.employeeId, name: employee.name, username: result.username, password: result.temporaryPassword }]);
    } catch (error) {
      console.error('Failed to reset employee password:', error);
      toast.error(i18n.t("toast:resetFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  const importEmployees = async (csv: string): Promise<ImportEmployeesResult | null> => {
    try {
      const result = await employeeApi.importEmployees(csv);
      await loadEmployees();
      setCredentials(result.credentials ?? []);
      if (result.failed.length === 0) {
        toast.success(i18n.t("toast:importDone"), {
          description: i18n.t("toast:importDoneDetail", { count: result.created }),
          duration: 15000,
        });
      } else {
        toast.warning(i18n.t("toast:importPartial"), {
          description: i18n.t("toast:importPartialDetail", { created: result.created, failed: result.failed.length }),
          duration: 15000,
        });
      }
      return result;
    } catch (error) {
      console.error('Failed to import employees:', error);
      toast.error(i18n.t("toast:importFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
      return null;
    }
  };

  return {
    employees,
    loading,
    addEmployee,
    updateEmployee,
    deleteEmployee,
    terminateEmployee,
    resetPassword,
    importEmployees,
    loadEmployees,
    credentials,
    clearCredentials: () => setCredentials([]),
  };
};
