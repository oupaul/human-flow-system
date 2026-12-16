export type BonusReason = "excluded" | "left" | "noPayroll" | "noRatio" | null;
export interface BonusTotals { pool: number; baseTotal: number; extraTotal: number; total: number; unallocated: number; ratioSum: number; paidCount: number }
export interface BonusSheet {
  id: number; year: number; quarter: number; name: string; payoutMonth: string; poolAmount: number; redistribute: boolean; note: string | null;
  status: "draft" | "pending_review" | "approved"; approvedBy: string | null; approvedAt: string | null;
  submittedBy: string | null; submittedAt: string | null; returnedBy: string | null; returnedAt: string | null; returnNote: string | null; reviewNote: string | null;
}
export interface BonusRow {
  id: number; employeeId: string; employeeName: string; department: string | null; employeeActive: boolean; noPayroll: boolean;
  ratio: number | null; extraAmount: number; extraNote: string | null; excluded: boolean; excludeReason: string | null;
  reason: BonusReason; eligible: boolean; share: number; baseAmount: number; finalAmount: number;
}
// 簽核：有指定覆核人員（沿用薪資覆核人員）時要先送審；沒有就由人資直接核定
export interface BonusReview { required: boolean; canSubmit: boolean; directApprove: boolean; canWithdraw: boolean; canReview: boolean; isReviewer: boolean }
export interface BonusDetail { sheet: BonusSheet; rows: BonusRow[]; totals: BonusTotals; review?: BonusReview }
export interface BonusSummary extends BonusSheet { rowCount: number; totals: BonusTotals }
export const defaultPayoutMonth = (year: number, quarter: number) => {
  const [plus, month] = ({ 1: [0, 8], 2: [0, 11], 3: [1, 2], 4: [1, 5] } as Record<number, [number, number]>)[quarter];
  return `${year + plus}-${String(month).padStart(2, "0")}`;
};
