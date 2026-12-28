
import { useSearchParams } from "react-router-dom";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Plus, Upload } from "lucide-react";
import {
  EmployeeFormData,
  emptyFormData,
  employeeToFormData,
  Employee
} from "@/types/employee";
import { useEmployees } from "@/hooks/useEmployees";
import { usePermissions } from "@/hooks/usePermissions";
import CredentialsDialog from "@/components/CredentialsDialog";
import { useEmployeeFilters } from "@/hooks/useEmployeeFilters";
import EmployeeFilters from "@/components/employees/EmployeeFilters";
import EmployeeTable from "@/components/employees/EmployeeTable";
import AddEmployeeDialog from "@/components/employees/AddEmployeeDialog";
import EditEmployeeDialog from "@/components/employees/EditEmployeeDialog";
import EmployeeDetailSheet from "@/components/employees/EmployeeDetailSheet";
import EmployeeConfirmDialogs from "@/components/employees/EmployeeConfirmDialogs";
import ImportEmployeesDialog from "@/components/employees/ImportEmployeesDialog";
import AttendanceAccountMapper from "@/components/AttendanceAccountMapper";
import CompensationDialog from "@/components/employees/CompensationDialog";
import { canViewSalary } from "@/services/authApi";
import { assetSourceApi, AssetSummary } from "@/services/assetSourceApi";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";

const Employees = () => {
  const { t } = useTranslation(["employees", "common", "reports"]);
  const { employees, loading, addEmployee, updateEmployee, deleteEmployee, terminateEmployee, resetPassword, importEmployees, loadEmployees, credentials, clearCredentials } = useEmployees();
  const [searchParams, setSearchParams] = useSearchParams();
  const [isMapAccountsOpen, setIsMapAccountsOpen] = useState(searchParams.get("mapAccounts") === "1");
  const { user } = useAuth();
  const { can } = usePermissions();
  const {
    searchTerm,
    setSearchTerm,
    selectedDepartment,
    setSelectedDepartment,
    selectedStatus,
    setSelectedStatus,
    compFilter,
    setCompFilter,
    filteredEmployees,
  } = useEmployeeFilters(employees);
  const showComp = canViewSalary(user?.role);
  const [showSalary, setShowSalary] = useState(false); // 每次進頁面都先隱藏薪資
  const [compensationFor, setCompensationFor] = useState<{ employeeId: string; name: string } | null>(null);
  const [assetSummary, setAssetSummary] = useState<AssetSummary | null>(null);
  const [assetFilter, setAssetFilter] = useState("all");
  useEffect(() => { if (showComp) assetSourceApi.summary().then(setAssetSummary).catch(() => setAssetSummary(null)); }, [showComp]);
  const assetActive = !!assetSummary?.enabled;
  const holdingOf = (email?: string) => assetSummary?.people?.[String(email ?? "").toLowerCase()]?.count ?? 0;
  const assetHoldingCount = employees.filter((e) => holdingOf(e.email) > 0).length;
  const visibleEmployees = assetActive && assetFilter === "holding" ? filteredEmployees.filter((e) => holdingOf(e.email) > 0) : filteredEmployees;
  const compIncompleteCount = employees.filter((e) => e.compSummary && e.compSummary.status !== "ok" && !e.excludeFromPayroll).length;

  const [isAddEmployeeOpen, setIsAddEmployeeOpen] = useState(false);
  const [isImportEmployeesOpen, setIsImportEmployeesOpen] = useState(false);
  const [isViewEmployeeOpen, setIsViewEmployeeOpen] = useState(false);
  const [isEditEmployeeOpen, setIsEditEmployeeOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [isTerminateConfirmOpen, setIsTerminateConfirmOpen] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<EmployeeFormData | null>(null);
  const [formData, setFormData] = useState<EmployeeFormData>(emptyFormData);

  // 處理表單輸入變更
  const handleFormChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    console.log('Form field changed:', name, value);
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  // 處理選擇變更
  const handleSelectChange = (name: string, value: string) => {
    console.log('Select field changed:', name, value);
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  // 處理勾選框變更
  const handleSwitchChange = (name: string, checked: boolean) => {
    console.log('Switch field changed:', name, checked);
    setFormData((prev) => ({ ...prev, [name]: checked }));
  };

  // 查看員工詳細資料
  const handleViewEmployee = (employee: Employee) => {
    const employeeFormData = employeeToFormData(employee);
    setSelectedEmployee(employeeFormData);
    setIsViewEmployeeOpen(true);
  };

  // 編輯員工資料
  const handleEditEmployee = (employee: Employee | EmployeeFormData) => {
    const employeeFormData = 'terminationDate' in employee && typeof employee.terminationDate === 'string' 
      ? employee as EmployeeFormData 
      : employeeToFormData(employee as Employee);
    setSelectedEmployee(employeeFormData);
    setFormData(employeeFormData);
    setIsEditEmployeeOpen(true);
  };

  // 重設員工登入密碼
  const handleResetPassword = (employee: Employee) => {
    resetPassword(employee.id);
  };

  // 刪除員工
  const handleDeleteEmployee = (employee: Employee) => {
    const employeeFormData = employeeToFormData(employee);
    setSelectedEmployee(employeeFormData);
    setIsDeleteConfirmOpen(true);
  };

  // 確認刪除員工
  const confirmDeleteEmployee = () => {
    if (selectedEmployee) {
      deleteEmployee(selectedEmployee.id);
      setIsDeleteConfirmOpen(false);
    }
  };

  // 處理員工離職
  const handleTerminateEmployee = (employee: Employee) => {
    const updatedEmployee = {
      ...employee,
      terminationDate: employee.terminationDate || new Date().toISOString().split('T')[0],
      terminationReason: employee.terminationReason || ""
    };
    const employeeFormData = employeeToFormData(updatedEmployee);
    setSelectedEmployee(employeeFormData);
    setFormData(employeeFormData);
    setIsTerminateConfirmOpen(true);
  };
  
  // 確認員工離職
  const confirmTerminateEmployee = () => {
    if (selectedEmployee && formData.terminationDate) {
      terminateEmployee(selectedEmployee.id, {
        terminationDate: formData.terminationDate,
        terminationReason: formData.terminationReason
      });
      setIsTerminateConfirmOpen(false);
    }
  };

  // 新增員工
  const handleAddEmployee = () => {
    console.log('Attempting to add employee with form data:', formData);
    addEmployee(formData);
    setIsAddEmployeeOpen(false);
    setFormData(emptyFormData);
  };

  // 更新員工資料
  const handleUpdateEmployee = () => {
    if (selectedEmployee) {
      console.log('Updating employee with form data:', formData);
      updateEmployee(formData);
      setIsEditEmployeeOpen(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold tracking-tight">{t("common:nav.employees")}</h1>
        </div>
        <div className="flex items-center justify-center h-64">
          <div className="text-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-hrms-accent mx-auto"></div>
            <p className="mt-2 text-muted-foreground">{t("common:common.loading")}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{t("common:nav.employees")}</h1>
        <div className="flex gap-2">
          {!user?.restrictedManager && can("people.attendanceAccounts") && (
            <Button variant="outline" onClick={() => setIsMapAccountsOpen(true)}>
              {t("employees:page.mapAccounts")}
            </Button>
          )}
          {!user?.restrictedManager && can("people.employeesImport") && (
            <Button variant="outline" onClick={() => setIsImportEmployeesOpen(true)}>
              <Upload className="mr-2 h-4 w-4" /> {t("employees:page.bulkImport")}
            </Button>
          )}
          {can("people.employeesEdit") && (
          <Button className="bg-hrms-accent" onClick={() => {
            setFormData(emptyFormData);
            setIsAddEmployeeOpen(true);
          }}>
            <Plus className="mr-2 h-4 w-4" /> {t("employees:page.addEmployee")}
          </Button>
          )}
        </div>
      </div>

      {/* 搜尋與篩選 */}
      <EmployeeFilters
        searchTerm={searchTerm}
        selectedDepartment={selectedDepartment}
        selectedStatus={selectedStatus}
        onSearchChange={setSearchTerm}
        onDepartmentChange={setSelectedDepartment}
        onStatusChange={setSelectedStatus}
        {...(showComp ? { compFilter, compIncompleteCount, onCompFilterChange: setCompFilter } : {})}
        {...(assetActive ? { assetFilter, assetHoldingCount, onAssetFilterChange: setAssetFilter } : {})}
      />

      {/* 員工表格 */}
      <EmployeeTable
        filteredEmployees={visibleEmployees}
        assetSummary={assetActive ? { people: assetSummary?.people ?? {}, error: assetSummary?.error } : null}
        onViewEmployee={handleViewEmployee}
        onEditEmployee={handleEditEmployee}
        onDeleteEmployee={handleDeleteEmployee}
        onTerminateEmployee={handleTerminateEmployee}
        onResetPassword={handleResetPassword}
        canEditAccount={!user?.restrictedManager && can("people.employeesEdit")}
        allowEdit={can("people.employeesEdit")}
        onAccountChanged={loadEmployees}
        showCompensation={showComp}
        showSalary={showSalary}
        onToggleSalary={() => setShowSalary((v) => !v)}
        onOpenCompensation={(e) => setCompensationFor({ employeeId: e.employeeId, name: e.name })}
      />

      <CompensationDialog
        employeeId={compensationFor?.employeeId ?? null}
        employeeName={compensationFor?.name}
        onClose={() => setCompensationFor(null)}
        onChanged={() => loadEmployees(true)}
      />

      <Dialog open={isMapAccountsOpen} onOpenChange={(open) => { setIsMapAccountsOpen(open); if (!open && searchParams.get("mapAccounts")) { searchParams.delete("mapAccounts"); setSearchParams(searchParams, { replace: true }); } }}>
        <DialogContent className="max-h-[90vh] max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t("reports:accountMap.title")}</DialogTitle>
            <DialogDescription>{t("reports:accountMap.description")}</DialogDescription>
          </DialogHeader>
          <AttendanceAccountMapper embedded onDone={() => { loadEmployees(); }} />
        </DialogContent>
      </Dialog>

      {/* 批次匯入員工對話框 */}
      <ImportEmployeesDialog
        open={isImportEmployeesOpen}
        onOpenChange={setIsImportEmployeesOpen}
        onImport={importEmployees}
      />

      {/* 新增員工對話框 */}
      <AddEmployeeDialog
        open={isAddEmployeeOpen}
        onOpenChange={setIsAddEmployeeOpen}
        formData={formData}
        onFormChange={handleFormChange}
        onSelectChange={handleSelectChange}
        onSwitchChange={handleSwitchChange}
        onSave={handleAddEmployee}
      />

      {/* 查看員工詳細資料 */}
      <EmployeeDetailSheet
        open={isViewEmployeeOpen}
        onOpenChange={setIsViewEmployeeOpen}
        employee={selectedEmployee}
        onEdit={can("people.employeesEdit") ? handleEditEmployee : undefined}
      />

      {/* 編輯員工資料 */}
      <EditEmployeeDialog
        open={isEditEmployeeOpen}
        onOpenChange={setIsEditEmployeeOpen}
        formData={formData}
        onFormChange={handleFormChange}
        onSelectChange={handleSelectChange}
        onSwitchChange={handleSwitchChange}
        onSave={handleUpdateEmployee}
      />

      {/* 確認對話框 */}
      <EmployeeConfirmDialogs
        deleteDialogOpen={isDeleteConfirmOpen}
        terminateDialogOpen={isTerminateConfirmOpen}
        selectedEmployee={selectedEmployee}
        onDeleteDialogChange={setIsDeleteConfirmOpen}
        onTerminateDialogChange={setIsTerminateConfirmOpen}
        onConfirmDelete={confirmDeleteEmployee}
        onConfirmTerminate={confirmTerminateEmployee}
      />

      <CredentialsDialog items={credentials} onClose={clearCredentials} />
    </div>
  );
};

export default Employees;
