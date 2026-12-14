export type Gender = "male" | "female";
export type ScheduleMode = "fixed" | "rotating";
export type WorkTimeMode = "standard" | "flex2w" | "flex4w" | "flex8w";

export interface CompSummary { status: "ok" | "incomplete" | "none"; effectiveDate?: string; monthlySalary?: number; laborInsuredSalary?: number | null; healthInsuredSalary?: number | null; pensionWage?: number | null }

export interface Employee {
  canEdit?: boolean; // 目前登入者可否修改這位員工（後端依權限回傳）
  canManageAccount?: boolean; // 可否重設密碼、離職、刪除
  id: number;
  name: string;
  employeeId: string;
  department: string;
  position: string;
  email: string;
  phone: string;
  joinDate: string;
  active: boolean;
  terminationDate?: string;
  terminationReason?: string;
  address: string;
  notes: string;
  monthlySalary?: number | null;
  compSummary?: CompSummary; // 只有人資與管理員會收到
  gender?: Gender | null;
  scheduleMode?: ScheduleMode | null;
  workTimeMode?: WorkTimeMode;
  workTimeCycleStart?: string | null;
  managerEmployeeId?: string | null;
  attendanceSource?: "import" | "system" | "none" | "door";
  attendanceSourceSince?: string | null;
  punchIpExempt?: boolean;
  excludeFromPayroll?: boolean;
  attendanceAccount?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface EmployeeFormData {
  id: number;
  name: string;
  employeeId: string;
  department: string;
  position: string;
  email: string;
  phone: string;
  joinDate: string;
  active: boolean;
  terminationDate: string;
  terminationReason: string;
  address: string;
  notes: string;
  monthlySalary: number | null;
  gender: Gender | "";
  // 出勤制度：空字串＝使用公司預設；排班制的休息日、例假日、國定假日都平移，日別依個人排班判斷
  scheduleMode: ScheduleMode | "";
  // 工時制度：standard＝一般工時；flex2w／flex4w／flex8w＝二週／四週／八週變形工時（需填週期起算日，只有 admin/hr 能設定）
  workTimeMode: WorkTimeMode;
  workTimeCycleStart: string;
  managerEmployeeId: string; // 直屬主管的員工編號（簽核流程用）
  // 出勤來源：import＝考勤由外部系統匯入；system＝使用系統打卡（匯入時略過）；punchIpExempt＝不受打卡 IP 限制（外勤）
  attendanceSource: "import" | "system" | "none" | "door";
  attendanceSourceSince: string; // 改用系統的啟用日（之前的資料仍可由外部匯入）
  punchIpExempt: boolean;
  excludeFromPayroll: boolean; // 不列入薪資計算（例如老闆），只有 admin/hr 能設定
  attendanceAccount: string;
  // 僅新增員工時使用：系統上線時導入既有員工，登記他們在此之前已休掉的特休天數
  initialAnnualLeaveUsed?: number | null;
  // 僅新增員工時使用：上一期遞延進來的特休天數（需在本期休完，否則週年結算時折現）
  initialCarriedInDays?: number | null;
}

export const statusOptions = [
  { value: "all", label: "全部" },
  { value: "active", label: "在職" },
  { value: "inactive", label: "離職" },
];

export const emptyFormData: EmployeeFormData = {
  id: 0,
  name: "",
  employeeId: "",
  department: "",
  position: "",
  email: "",
  phone: "",
  joinDate: "",
  active: true,
  terminationDate: "",
  terminationReason: "",
  address: "",
  notes: "",
  monthlySalary: null,
  gender: "",
  scheduleMode: "",
  workTimeMode: "standard",
  workTimeCycleStart: "",
  managerEmployeeId: "",
  attendanceSource: "import",
  attendanceSourceSince: "",
  punchIpExempt: false,
  excludeFromPayroll: false,
  attendanceAccount: "",
  initialAnnualLeaveUsed: null,
  initialCarriedInDays: null,
};

export const employeeToFormData = (employee: Employee): EmployeeFormData => {
  return {
    id: employee.id,
    name: employee.name,
    employeeId: employee.employeeId,
    department: employee.department,
    position: employee.position,
    email: employee.email,
    phone: employee.phone,
    joinDate: employee.joinDate,
    active: employee.active,
    terminationDate: employee.terminationDate || "",
    terminationReason: employee.terminationReason || "",
    address: employee.address || "",
    notes: employee.notes || "",
    monthlySalary: employee.monthlySalary ?? null,
    gender: employee.gender || "",
    scheduleMode: employee.scheduleMode || "",
    workTimeMode: employee.workTimeMode || "standard",
    workTimeCycleStart: employee.workTimeCycleStart || "",
    managerEmployeeId: employee.managerEmployeeId || "",
    attendanceSource: employee.attendanceSource || "import",
    attendanceSourceSince: employee.attendanceSourceSince ? String(employee.attendanceSourceSince).slice(0, 10) : "",
    punchIpExempt: !!employee.punchIpExempt,
    excludeFromPayroll: !!employee.excludeFromPayroll,
    attendanceAccount: employee.attendanceAccount || "",
  };
};
