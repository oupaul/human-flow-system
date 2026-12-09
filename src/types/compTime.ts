export interface CompTimeGrant {
  id: number;
  employeeId: string;
  employee: string;
  overtimeApplicationId: number | null; // null＝人資手動核給
  overtimeDate: string | null;
  overtimeHours: number | null;
  note?: string | null;
  hours: number;
  usedHours: number;
  deadline: string;
  settledAt: string | null;
  cashOutHours: number | null;
  cashOutAmount: number | null;
}

export interface PendingCompTimeSettlement extends CompTimeGrant {
  monthlySalary: number | null;
}

export interface SettleCompTimeGrantResult {
  message: string;
  cashOutHours: number;
  cashOutAmount: number | null;
  warning: string | null;
}
