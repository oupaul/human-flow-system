export interface FixedItem { name: string; amount: number; kind: "add" | "deduct"; includeInInsured: boolean; includeInHourly: boolean; taxable: boolean }
export interface InsuredSuggestion { base: number; fixedTotal: number; fixedInsured: number; labor: number | null; health: number | null; pension: number | null }

export interface Compensation {
  id: number;
  employeeId: string;
  effectiveDate: string;
  monthlySalary: number;
  laborInsuredSalary: number | null;
  healthInsuredSalary: number | null;
  pensionWage: number | null;
  voluntaryPensionRate: number | null;
  healthDependents: number | null;
  fixedItems: FixedItem[];
  mealExempt: number | null;
  payType: "monthly" | "hourly";
  hourlyRate: number | null;
  hourlyMode?: "shift" | "flex";
  hourlyBreakMinutes?: number;
  notes: string | null;
  changedBy: string | null;
  updated_at?: string;
}

export type CompensationFormData = Omit<Compensation, "id" | "employeeId" | "changedBy" | "updated_at">;
