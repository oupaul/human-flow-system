import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { employeeApi } from "@/services/employeeApi";
import { Employee, EmployeeFormData } from "@/types/employee";

const NONE = "none";

interface Props {
  idPrefix: string;
  formData: EmployeeFormData;
  onSelectChange: (name: string, value: string) => void;
}

// 直屬主管：多層簽核的「直屬主管」關卡依這個欄位找人（僅人資與管理員可設定）
const ManagerField = ({ idPrefix, formData, onSelectChange }: Props) => {
  const { t } = useTranslation("employees");
  const [people, setPeople] = useState<Employee[]>([]);

  useEffect(() => {
    employeeApi.getEmployees().then(setPeople).catch((error) => console.error("Failed to load employees:", error));
  }, []);

  return (
    <div className="space-y-2">
      <Label htmlFor={`${idPrefix}Manager`}>{t("form.manager")}</Label>
      <Select value={formData.managerEmployeeId || NONE} onValueChange={(v) => onSelectChange("managerEmployeeId", v === NONE ? "" : v)}>
        <SelectTrigger id={`${idPrefix}Manager`}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t("form.managerNone")}</SelectItem>
          {people.filter((p) => p.employeeId !== formData.employeeId && (p.active || p.employeeId === formData.managerEmployeeId)).map((p) => (
            <SelectItem key={p.employeeId} value={p.employeeId}>{p.name}（{p.employeeId}）· {p.department}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{t("form.managerHint")}</p>
    </div>
  );
};

export default ManagerField;
