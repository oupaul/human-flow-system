// 人事成本的明細（遲到、加班、津貼、請假）上，每一天都可以跳到能調整它的頁面。
// 一律開新分頁，不會丟掉人事成本畫面上的位置；各頁面讀取這些網址參數後自動定位。
const url = (path: string, params: Record<string, string>) => `${path}?${new URLSearchParams(params).toString()}`;

export const dayLinks = {
  // 遲到：考勤核對，開啟該員工當月的核對視窗並標示那一天
  late: (employeeId: string, date: string) => url("/attendance-review", { month: date.slice(0, 7), employee: employeeId, date }),
  // 加班：假別管理的加班申請列表，篩出該員工那一天
  overtime: (employeeId: string, date: string) => url("/leave-management", { tab: "overtime", q: employeeId, from: date, to: date }),
  // 假日排班津貼：班表，定位到該員工那一天的格子
  allowance: (employeeId: string, date: string) => url("/schedule", { month: date.slice(0, 7), employee: employeeId, date }),
  // 請假（不能直接在人事成本編輯時用）：假別管理的請假申請列表，篩出該員工涵蓋那一天的申請
  leave: (employeeId: string, from: string, to?: string) => url("/leave-management", { tab: "applications", q: employeeId, from, to: to ?? from }),
};
