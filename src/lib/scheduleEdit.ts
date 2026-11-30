// 班表拖曳編輯的純資料處理（不含畫面），方便單獨測試。
import { CellInput, OffType, ScheduleCell, ShiftType } from "@/types/schedule";

export interface CellRef {
  employeeId: string;
  date: string;
}

// 畫筆：select＝選取（點開對話框、拖曳對調）；其餘＝把劃過的格子填成該內容
export type Tool =
  | { type: "select" }
  | { type: "shift"; shiftTypeId: number }
  | { type: "off"; offType: OffType }
  | { type: "clear" };

export const cellKey = (c: CellRef) => `${c.employeeId}|${c.date}`;

export const sameTool = (a: Tool, b: Tool) =>
  a.type === b.type
  && (a.type !== "shift" || a.shiftTypeId === (b as { shiftTypeId: number }).shiftTypeId)
  && (a.type !== "off" || a.offType === (b as { offType: OffType }).offType);

// 目前格子內容轉成「存回去要送什麼」；沒有內容＝清除
export const toInput = (ref: CellRef, cell: ScheduleCell | undefined): CellInput => {
  const base = { employeeId: ref.employeeId, date: ref.date };
  if (!cell) return { ...base, clear: true };
  return cell.kind === "shift" ? { ...base, kind: "shift", shiftTypeId: cell.shiftTypeId! } : { ...base, kind: "off", offType: cell.offType! };
};

export const paintInput = (ref: CellRef, tool: Exclude<Tool, { type: "select" }>): CellInput => {
  const base = { employeeId: ref.employeeId, date: ref.date };
  if (tool.type === "clear") return { ...base, clear: true };
  return tool.type === "shift" ? { ...base, kind: "shift", shiftTypeId: tool.shiftTypeId } : { ...base, kind: "off", offType: tool.offType };
};

// 對調兩格內容（其中一格是空的就等於搬移）
export const swapInputs = (a: CellRef, b: CellRef, cells: Map<string, ScheduleCell>): CellInput[] => [
  toInput(a, cells.get(cellKey(b))),
  toInput(b, cells.get(cellKey(a))),
];

const sameContent = (input: CellInput, cell: ScheduleCell | undefined) => {
  if ("clear" in input) return !cell;
  if (!cell || cell.kind !== input.kind) return false;
  return input.kind === "shift" ? cell.shiftTypeId === input.shiftTypeId : cell.offType === input.offType;
};

// 只保留真的會改變內容的格子
export const onlyChanges = (inputs: CellInput[], cells: Map<string, ScheduleCell>) => inputs.filter((i) => !sameContent(i, cells.get(cellKey(i))));

// 儲存前先在畫面上套用（發布狀態比照後端：改既有格子維持原狀態，新格子是草稿）
export const applyLocally = (rows: ScheduleCell[], inputs: CellInput[], shiftTypes: ShiftType[]): ScheduleCell[] => {
  const map = new Map(rows.map((r) => [cellKey(r), r]));
  for (const input of inputs) {
    const key = cellKey(input);
    if ("clear" in input) { map.delete(key); continue; }
    const shift = input.kind === "shift" ? shiftTypes.find((s) => s.id === input.shiftTypeId) : undefined;
    map.set(key, {
      employeeId: input.employeeId, date: input.date, kind: input.kind,
      shiftTypeId: shift?.id ?? null, offType: input.kind === "off" ? input.offType : null,
      published: map.get(key)?.published ?? false,
      shiftName: shift?.name ?? null, shiftLabel: shift?.label ?? null, startTime: shift?.startTime ?? null, endTime: shift?.endTime ?? null,
    });
  }
  return [...map.values()];
};

export interface Counts { shift: number; regular_off: number; rest_day: number; national_holiday: number; byShift: Record<number, number> }

export const emptyCounts = (): Counts => ({ shift: 0, regular_off: 0, rest_day: 0, national_holiday: 0, byShift: {} });

// 每位員工、每一天的班數與各類排休數（只算有填的格子）
export const countCells = (rows: ScheduleCell[], employeeIds: Set<string>) => {
  const byEmployee = new Map<string, Counts>();
  const byDate = new Map<string, Counts>();
  for (const r of rows) {
    if (!employeeIds.has(r.employeeId)) continue;
    for (const [map, key] of [[byEmployee, r.employeeId], [byDate, r.date]] as const) {
      const c = map.get(key) ?? emptyCounts();
      if (r.kind === "shift") {
        c.shift += 1;
        c.byShift[r.shiftTypeId!] = (c.byShift[r.shiftTypeId!] ?? 0) + 1;
      } else if (r.offType) c[r.offType] += 1;
      map.set(key, c);
    }
  }
  return { byEmployee, byDate };
};
