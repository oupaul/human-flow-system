import { LeaveType } from "@/types/leave";

export const LEAVE_TYPE_CATEGORIES = ["statutory", "company", "comp", "other"] as const;
export type LeaveTypeCategory = (typeof LEAVE_TYPE_CATEGORIES)[number];

// 假別依分類分組（法定假、公司福利假、補休、其他），沒有任何假別的分類不出現；組內維持原本的順序
export const groupLeaveTypes = <T extends Pick<LeaveType, "category">>(types: T[]) =>
  LEAVE_TYPE_CATEGORIES
    .map((category) => ({ category, items: types.filter((t) => (t.category ?? "other") === category) }))
    .filter((g) => g.items.length > 0);
