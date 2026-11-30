import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Card,
  CardContent
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Search, Filter } from "lucide-react";
import { statusOptions } from "@/types/employee";
import { departmentApi } from "@/services/departmentApi";
import { Department } from "@/types/department";

interface EmployeeFiltersProps {
  searchTerm: string;
  selectedDepartment: string;
  selectedStatus: string;
  onSearchChange: (value: string) => void;
  onDepartmentChange: (value: string) => void;
  onStatusChange: (value: string) => void;
}

const EmployeeFilters = ({
  searchTerm,
  selectedDepartment,
  selectedStatus,
  onSearchChange,
  onDepartmentChange,
  onStatusChange
}: EmployeeFiltersProps) => {
  const { t } = useTranslation(["employees", "common"]);
  const [departments, setDepartments] = useState<Department[]>([]);

  useEffect(() => {
    departmentApi.getDepartments().then(setDepartments).catch(() => setDepartments([]));
  }, []);

  return (
    <Card>
      <CardContent className="p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full md:w-80">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder={t("employees:filters.searchPlaceholder")}
              className="pl-8"
              value={searchTerm}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="h-4 w-4 text-muted-foreground" />
            <div className="flex items-center gap-2">
              <Label htmlFor="department-filter" className="whitespace-nowrap">
                {t("employees:filters.departmentLabel")}
              </Label>
              <Select
                value={selectedDepartment}
                onValueChange={onDepartmentChange}
              >
                <SelectTrigger id="department-filter" className="w-[140px]">
                  <SelectValue placeholder={t("employees:filters.departmentPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("employees:filters.allDepartments")}</SelectItem>
                  {departments.map((dept) => (
                    <SelectItem key={dept.id} value={dept.name}>
                      {dept.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="status-filter" className="whitespace-nowrap">
                {t("employees:filters.statusLabel")}
              </Label>
              <Select
                value={selectedStatus}
                onValueChange={onStatusChange}
              >
                <SelectTrigger id="status-filter" className="w-[100px]">
                  <SelectValue placeholder={t("employees:filters.statusPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map((status) => (
                    <SelectItem key={status.value} value={status.value}>
                      {status.value === "all" ? t("common:common.all", { defaultValue: status.label }) : t(`employees:status.${status.value}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

export default EmployeeFilters;
