
import { useState, useMemo } from "react";
import { Employee } from "@/types/employee";

export const useEmployeeFilters = (employees: Employee[]) => {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedDepartment, setSelectedDepartment] = useState("all");
  const [selectedStatus, setSelectedStatus] = useState("all");
  const [compFilter, setCompFilter] = useState("all"); // all | incomplete（投保資料未完整或沒有薪資紀錄）

  const filteredEmployees = useMemo(() => {
    return employees.filter((employee) => {
      const matchesSearch = 
        employee.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        employee.employeeId.toLowerCase().includes(searchTerm.toLowerCase()) ||
        employee.email.toLowerCase().includes(searchTerm.toLowerCase());
      
      const matchesDepartment = 
        selectedDepartment === "all" || 
        employee.department === selectedDepartment;
      
      const matchesStatus =
        selectedStatus === "all" ||
        (selectedStatus === "active" && employee.active) ||
        (selectedStatus === "inactive" && !employee.active);
      
      const matchesComp = compFilter === "all" || (!!employee.compSummary && employee.compSummary.status !== "ok" && !employee.excludeFromPayroll);
      return matchesSearch && matchesDepartment && matchesStatus && matchesComp;
    });
  }, [employees, searchTerm, selectedDepartment, selectedStatus, compFilter]);

  return {
    searchTerm,
    setSearchTerm,
    selectedDepartment,
    setSelectedDepartment,
    selectedStatus,
    setSelectedStatus,
    compFilter,
    setCompFilter,
    filteredEmployees,
  };
};
