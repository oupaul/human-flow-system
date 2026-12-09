// 試算明細的請假扣款分組：事假、病假各自獨立，其他有扣薪的假別（生理假等）合併成一組
export type LeaveGroup = "personal" | "sick" | "other";

export const leaveGroupOf = (leaveType: string): LeaveGroup => (leaveType === "事假" ? "personal" : leaveType === "病假" ? "sick" : "other");

interface Line { leaveType: string; days: number; amount: number }

export function leaveGroupTotals(raw: string | null): Record<LeaveGroup, { amount: number; days: number }> {
  const totals = { personal: { amount: 0, days: 0 }, sick: { amount: 0, days: 0 }, other: { amount: 0, days: 0 } };
  try {
    const lines = (raw ? JSON.parse(raw).leave : []) as Line[] | undefined;
    for (const l of lines ?? []) {
      if (!(l.amount > 0)) continue; // 不扣薪的假別（特休、補休等）只在明細裡列出
      const g = totals[leaveGroupOf(l.leaveType)];
      g.amount += l.amount; g.days += Number(l.days);
    }
  } catch { /* 明細壞掉就當沒有 */ }
  return totals;
}
