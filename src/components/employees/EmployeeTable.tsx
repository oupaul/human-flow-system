
import { useLoginMode } from "@/hooks/useLoginMode";
import { useTranslation } from "react-i18next";
import {
  Table,
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import { 
  Card, 
  CardContent, 
  CardHeader, 
  CardTitle, 
  CardDescription 
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import {
  Pencil,
  FileText,
  Trash2,
  Badge,
  UserX,
  User,
  Phone,
  Mail,
  Calendar,
  Briefcase,
  KeyRound,
  Eye,
  EyeOff
} from "lucide-react";
import { Employee, EmployeeFormData } from "@/types/employee";
import AccountCell from "@/components/employees/AccountCell";
import CompensationCell from "@/components/employees/CompensationCell";

interface EmployeeTableProps {
  filteredEmployees: Employee[];
  onViewEmployee: (employee: Employee) => void;
  onEditEmployee: (employee: Employee) => void;
  onDeleteEmployee: (employee: Employee) => void;
  onTerminateEmployee: (employee: Employee) => void;
  onResetPassword: (employee: Employee) => void;
  canEditAccount?: boolean;
  allowEdit?: boolean; // 管理員收回「員工資料」編輯時為 false：隱藏編輯、重設密碼、離職、刪除
  onAccountChanged?: () => void;
  // 人資與管理員：顯示「薪資與投保」欄，點了直接開薪資視窗
  showCompensation?: boolean;
  onOpenCompensation?: (employee: Employee) => void;
  // 資產來源有設定時：每位同仁的借用件數（key 是小寫 Email）；error 有值代表暫時查不到
  assetSummary?: { people: Record<string, { count: number; overdueCount: number }>; error?: string } | null;
  showSalary?: boolean; // 薪資預設隱藏，表頭的眼睛切換
  onToggleSalary?: () => void;
}

const EmployeeTable = ({
  filteredEmployees,
  onViewEmployee,
  onEditEmployee,
  onDeleteEmployee,
  onTerminateEmployee,
  onResetPassword,
  canEditAccount = false,
  allowEdit = true,
  onAccountChanged,
  showCompensation = false,
  onOpenCompensation,
  showSalary = false,
  onToggleSalary,
  assetSummary = null
}: EmployeeTableProps) => {
  const { t } = useTranslation(["employees", "common"]);
  const { ssoOnly } = useLoginMode();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("employees:table.title")}</CardTitle>
        <CardDescription>
          {t("employees:table.count", { count: filteredEmployees.length })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("common:table.employeeId")}</TableHead>
                <TableHead>{t("common:table.name")}</TableHead>
                <TableHead>{t("common:table.department")}</TableHead>
                <TableHead>{t("common:table.position")}</TableHead>
                <TableHead>{t("employees:table.headers.email")}</TableHead>
                <TableHead>{t("employees:table.headers.attendanceAccount")}</TableHead>
                {showCompensation && (
                  <TableHead>
                    <span className="inline-flex items-center gap-1">
                      {t("employees:table.headers.compensation")}
                      <button type="button" onClick={onToggleSalary} title={showSalary ? t("employees:compensation.summary.hideAmounts") : t("employees:compensation.summary.showAmounts")} aria-label={showSalary ? t("employees:compensation.summary.hideAmounts") : t("employees:compensation.summary.showAmounts")} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                        {showSalary ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </span>
                  </TableHead>
                )}
                {assetSummary && <TableHead>{t("employees:assets.column.header")}</TableHead>}
                <TableHead>{t("common:table.status")}</TableHead>
                <TableHead className="text-right">{t("common:table.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredEmployees.length > 0 ? (
                filteredEmployees.map((employee) => (
                  <TableRow key={employee.id} className={!employee.active ? "bg-muted/30" : ""}>
                    <TableCell className="font-medium">{employee.employeeId}</TableCell>
                    <TableCell>
                      <HoverCard>
                        <HoverCardTrigger asChild>
                          <span className="cursor-pointer underline-offset-4 hover:underline">
                            {employee.name}
                          </span>
                        </HoverCardTrigger>
                        <HoverCardContent className="w-80">
                          <div className="flex justify-between space-x-4">
                            <div className="space-y-1">
                              <h4 className="text-sm font-semibold">{employee.name}</h4>
                              <div className="flex items-center pt-2">
                                <Badge className="mr-2 h-4 w-4" />
                                <span className="text-xs text-muted-foreground">{employee.employeeId}</span>
                              </div>
                              <div className="flex items-center pt-2">
                                <Briefcase className="mr-2 h-4 w-4" />
                                <span className="text-xs text-muted-foreground">{employee.position}, {employee.department}</span>
                              </div>
                              <div className="flex items-center pt-2">
                                <Mail className="mr-2 h-4 w-4" />
                                <span className="text-xs text-muted-foreground">{employee.email}</span>
                              </div>
                              <div className="flex items-center pt-2">
                                <Phone className="mr-2 h-4 w-4" />
                                <span className="text-xs text-muted-foreground">{employee.phone}</span>
                              </div>
                              <div className="flex items-center pt-2">
                                <Calendar className="mr-2 h-4 w-4" />
                                <span className="text-xs text-muted-foreground">
                                  {employee.active
                                    ? t("employees:table.joinDateHover", { date: employee.joinDate })
                                    : t("employees:table.joinTerminationHover", { joinDate: employee.joinDate, terminationDate: employee.terminationDate })}
                                </span>
                              </div>
                            </div>
                          </div>
                        </HoverCardContent>
                      </HoverCard>
                    </TableCell>
                    <TableCell>{employee.department}</TableCell>
                    <TableCell>{employee.position}</TableCell>
                    <TableCell>{employee.email}</TableCell>
                    <TableCell><AccountCell employee={employee} canEdit={canEditAccount} onChanged={onAccountChanged} /></TableCell>
                    {showCompensation && (
                      <TableCell>
                        <CompensationCell employee={employee} onOpen={() => onOpenCompensation?.(employee)} reveal={showSalary} />
                      </TableCell>
                    )}
                    {assetSummary && (
                      <TableCell>
                        {assetSummary.error ? <span className="text-xs text-muted-foreground" title={t("employees:assets.column.unavailable", { error: assetSummary.error })}>?</span> : (() => {
                          const held = assetSummary.people[String(employee.email ?? "").toLowerCase()];
                          if (!held || held.count === 0) return <span className="text-xs text-muted-foreground">—</span>;
                          return (
                            <button type="button" onClick={() => onViewEmployee(employee)} title={`${t("employees:assets.column.cellTitle", { count: held.count })}${held.overdueCount ? `；${t("employees:assets.column.overdueTitle", { overdue: held.overdueCount })}` : ""}`}
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${held.overdueCount ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
                              {held.count}
                            </button>
                          );
                        })()}
                      </TableCell>
                    )}
                    <TableCell>
                      <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        employee.active
                          ? "bg-green-50 text-green-700"
                          : "bg-red-50 text-red-700"
                      }`}>
                        {employee.active ? t("employees:status.active") : t("employees:status.inactive")}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onViewEmployee(employee)}
                          title={t("employees:table.actions.viewDetail")}
                        >
                          <FileText className="h-4 w-4" />
                        </Button>
                        {allowEdit && employee.canEdit !== false && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onEditEmployee(employee)}
                          title={t("employees:table.actions.editData")}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        )}
                        {allowEdit && !ssoOnly && employee.canManageAccount !== false && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onResetPassword(employee)}
                          title={t("employees:table.actions.resetPassword")}
                        >
                          <KeyRound className="h-4 w-4" />
                        </Button>
                        )}
                        {allowEdit && employee.active && employee.canManageAccount !== false && (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => onTerminateEmployee(employee)}
                            title={t("employees:table.actions.terminate")}
                          >
                            <UserX className="h-4 w-4 text-hrms-warning" />
                          </Button>
                        )}
                        {allowEdit && employee.canManageAccount !== false && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onDeleteEmployee(employee)}
                          title={t("employees:table.actions.delete")}
                        >
                          <Trash2 className="h-4 w-4 text-hrms-danger" />
                        </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={(showCompensation ? 9 : 8) + (assetSummary ? 1 : 0)} className="h-24 text-center">
                    {t("employees:table.empty")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
};

export default EmployeeTable;
