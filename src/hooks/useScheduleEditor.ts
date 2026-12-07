import { MouseEvent, PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import i18n from "@/i18n/config";
import { todayStr } from "@/lib/taipeiDate";
import { CellRef, Tool, applyLocally, cellKey, onlyChanges, paintInput, swapInputs, toInput } from "@/lib/scheduleEdit";
import { scheduleApi } from "@/services/scheduleApi";
import { CellInput, MonthSchedule, OffType } from "@/types/schedule";

const MAX_UNDO = 30;
// 數字鍵順序：班別（依清單）→ 例 → 休 → 國；0＝清除
const OFF_ORDER: OffType[] = ["regular_off", "rest_day", "national_holiday"];

interface Options {
  data: MonthSchedule | null;
  setData: (data: MonthSchedule) => void;
  canEdit: boolean;
  resetKey: string; // 換月份或部門時清掉復原紀錄並重新鎖定過去日期
  reload: () => void; // 靜默重新讀取（更新警示與發布狀態）
  invalidate: () => void; // 讓進行中的讀取作廢，避免舊資料蓋掉剛畫上去的內容
  onOpenCell: (ref: CellRef) => void;
  pastAlwaysLocked: boolean; // 主管：過去日期不能解鎖
}

// 班表的拖曳編輯：畫筆（點或按住劃過）、拖曳對調、復原、過去日期保護、鍵盤快捷鍵
export const useScheduleEditor = ({ data, setData, canEdit, resetKey, reload, invalidate, onOpenCell, pastAlwaysLocked }: Options) => {
  const [tool, setTool] = useState<Tool>({ type: "select" });
  const [unlockPast, setUnlockPast] = useState(false);
  const [history, setHistory] = useState<CellInput[][]>([]);
  const [saving, setSaving] = useState(false);
  const [stroke, setStroke] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<{ from: string; over: string | null } | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingRef = useRef(0);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const strokeRef = useRef<Map<string, CellRef> | null>(null);
  const dragRef = useRef<{ from: CellRef; over: CellRef | null } | null>(null);
  const pointerRef = useRef("mouse");
  const swappedRef = useRef(false);

  const today = todayStr();
  const isLocked = useCallback((date: string) => (pastAlwaysLocked || !unlockPast) && date < today, [pastAlwaysLocked, unlockPast, today]);
  const warnLocked = () => toast.info(i18n.t(pastAlwaysLocked ? "schedule:editor.lockedManager" : "schedule:editor.lockedHint"), { id: "schedule-locked" });

  const tools = useMemo<Exclude<Tool, { type: "select" }>[]>(() => [
    ...(data?.shiftTypes ?? []).filter((s) => s.active).map((s) => ({ type: "shift" as const, shiftTypeId: s.id })),
    ...OFF_ORDER.map((offType) => ({ type: "off" as const, offType })),
  ], [data?.shiftTypes]);

  const cancelGesture = () => {
    strokeRef.current = null;
    dragRef.current = null;
    setStroke(new Set());
    setDrag(null);
  };

  useEffect(() => {
    setHistory([]);
    setUnlockPast(false);
    cancelGesture();
  }, [resetKey]);

  // 先在畫面套用，再依序送出；失敗時重新讀取伺服器的實際內容
  const commit = useCallback((inputs: CellInput[], record = true) => {
    const current = dataRef.current;
    if (!current) return;
    const cells = new Map(current.rows.map((r) => [cellKey(r), r]));
    const changes = onlyChanges(inputs, cells);
    if (changes.length === 0) return;
    const inverse = changes.map((c) => toInput(c, cells.get(cellKey(c))));
    if (record) setHistory((h) => [...h.slice(-(MAX_UNDO - 1)), inverse]);
    invalidate();
    dataRef.current = { ...current, rows: applyLocally(current.rows, changes, current.shiftTypes) };
    setData(dataRef.current);
    pendingRef.current += 1;
    setSaving(true);
    queueRef.current = queueRef.current
      .then(() => scheduleApi.setCells(changes))
      .catch((error) => {
        setHistory((h) => h.filter((entry) => entry !== inverse));
        toast.error(i18n.t("common:common.saveFailed"), { description: error instanceof Error ? error.message : undefined, duration: 8000 });
      })
      .finally(() => {
        pendingRef.current -= 1;
        if (pendingRef.current === 0) {
          setSaving(false);
          reloadRef.current();
        }
      });
  }, [invalidate, setData]);

  const undo = useCallback(() => {
    const last = history.at(-1);
    if (!last) return;
    setHistory(history.slice(0, -1));
    commit(last, false);
  }, [history, commit]);

  // 放開滑鼠時才真正寫入
  useEffect(() => {
    const finish = () => {
      if (strokeRef.current && tool.type !== "select") commit([...strokeRef.current.values()].map((ref) => paintInput(ref, tool)));
      const moving = dragRef.current;
      if (moving?.over && cellKey(moving.over) !== cellKey(moving.from) && dataRef.current) {
        swappedRef.current = true;
        commit(swapInputs(moving.from, moving.over, new Map(dataRef.current.rows.map((r) => [cellKey(r), r]))));
      }
      cancelGesture();
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancelGesture);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancelGesture);
    };
  }, [tool, commit]);

  useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable=true]") || document.querySelector("[role=dialog], [role=alertdialog]")) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape" || e.key.toLowerCase() === "v") {
        cancelGesture();
        setTool({ type: "select" });
      } else if (e.key === "0") setTool({ type: "clear" });
      else if (/^[1-9]$/.test(e.key) && tools[Number(e.key) - 1]) setTool(tools[Number(e.key) - 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canEdit, undo, tools]);

  const cellHandlers = (ref: CellRef) => ({
    onPointerDown: (e: PointerEvent) => {
      pointerRef.current = e.pointerType;
      swappedRef.current = false;
      // 觸控時拖曳要留給畫面捲動，改由點一下處理
      if (!canEdit || e.pointerType === "touch" || e.button !== 0) return;
      if (isLocked(ref.date)) { warnLocked(); return; }
      e.preventDefault();
      // 觸控筆會把指標鎖在起點格子，放開鎖定後劃過其他格子才收得到事件
      const element = e.currentTarget as Element;
      if (element.hasPointerCapture?.(e.pointerId)) element.releasePointerCapture(e.pointerId);
      if (tool.type === "select") {
        dragRef.current = { from: ref, over: ref };
        setDrag({ from: cellKey(ref), over: null });
      } else {
        strokeRef.current = new Map([[cellKey(ref), ref]]);
        setStroke(new Set(strokeRef.current.keys()));
      }
    },
    onPointerEnter: () => {
      if (strokeRef.current && !isLocked(ref.date)) {
        strokeRef.current.set(cellKey(ref), ref);
        setStroke(new Set(strokeRef.current.keys()));
      }
      if (dragRef.current) {
        const over = isLocked(ref.date) ? null : ref;
        dragRef.current.over = over;
        setDrag({ from: cellKey(dragRef.current.from), over: over ? cellKey(over) : null });
      }
    },
    onClick: (e: MouseEvent) => {
      if (!canEdit) return;
      if (tool.type !== "select") {
        // 滑鼠的畫筆在放開時已經處理；這裡只處理觸控點按與鍵盤操作
        if (pointerRef.current !== "touch" && e.detail !== 0) return;
        if (isLocked(ref.date)) warnLocked(); else commit([paintInput(ref, tool)]);
        return;
      }
      if (swappedRef.current) { swappedRef.current = false; return; }
      if (isLocked(ref.date)) warnLocked(); else onOpenCell(ref);
    },
  });

  // 拖到表格外放開不算
  const leaveGrid = () => {
    if (!dragRef.current) return;
    dragRef.current.over = null;
    setDrag({ from: cellKey(dragRef.current.from), over: null });
  };

  return {
    tool, setTool, tools, unlockPast, setUnlockPast, isLocked, saving, stroke, drag, commit, undo,
    canUndo: history.length > 0, resetHistory: () => setHistory([]), cellHandlers, leaveGrid,
  };
};
