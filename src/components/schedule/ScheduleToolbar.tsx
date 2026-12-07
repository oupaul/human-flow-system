import { useTranslation } from "react-i18next";
import { Eraser, Loader2, Lock, LockOpen, MousePointer2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { OFF_CLASS, OFF_SHORT, SHIFT_CLASSES } from "@/components/schedule/scheduleStyles";
import { Tool, sameTool } from "@/lib/scheduleEdit";
import { ShiftType } from "@/types/schedule";

interface Props {
  tool: Tool;
  tools: Exclude<Tool, { type: "select" }>[];
  onSelect: (tool: Tool) => void;
  shiftTypes: ShiftType[];
  shiftIndex: (id: number | null) => number;
  canUndo: boolean;
  onUndo: () => void;
  unlockPast: boolean;
  onUnlockPast: (value: boolean) => void;
  saving: boolean;
  pastAlwaysLocked?: boolean;
}

// 編輯工具列：選取（點開／拖曳對調）、各班別與排休畫筆、清除、復原、過去日期鎖定
const ScheduleToolbar = ({ tool, tools, onSelect, shiftTypes, shiftIndex, canUndo, onUndo, unlockPast, onUnlockPast, saving, pastAlwaysLocked }: Props) => {
  const { t } = useTranslation("schedule");
  const button = (value: Tool, label: React.ReactNode, title: string, key: string, color = "") => {
    const active = sameTool(tool, value);
    return (
      <button key={key + title} type="button" title={`${title}（${key}）`} aria-pressed={active} onClick={() => onSelect(value)}
        className={`flex h-9 items-center gap-1 rounded-md border px-3 text-sm ${color || "bg-white"} ${active ? "ring-2 ring-blue-600 ring-offset-1" : "opacity-80 hover:opacity-100"}`}>
        {label}
        <kbd className="hidden text-[10px] text-muted-foreground sm:inline">{key}</kbd>
      </button>
    );
  };

  return (
    <div className="sticky top-0 z-20 space-y-1 rounded-md border bg-white/95 p-2">
      <div className="flex flex-wrap items-center gap-2">
        {button({ type: "select" }, <><MousePointer2 className="h-4 w-4" />{t("editor.select")}</>, t("editor.select"), "V")}
        {tools.map((value, i) => {
          if (value.type === "shift") {
            const shift = shiftTypes.find((s) => s.id === value.shiftTypeId);
            return button(value, <span className="font-medium">{shift?.label}</span>, shift?.name ?? "", String(i + 1), SHIFT_CLASSES[shiftIndex(value.shiftTypeId) % SHIFT_CLASSES.length]);
          }
          if (value.type !== "off") return null;
          return button(value, <span className="font-medium">{OFF_SHORT[value.offType]}</span>, t(`off.${value.offType}`), String(i + 1), OFF_CLASS[value.offType]);
        })}
        {button({ type: "clear" }, <><Eraser className="h-4 w-4" />{t("editor.clear")}</>, t("editor.clear"), "0")}
        <Button variant="outline" size="sm" onClick={onUndo} disabled={!canUndo}><Undo2 className="mr-1 h-4 w-4" />{t("editor.undo")}</Button>
        <div className="ml-auto flex items-center gap-3">
          {saving && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />{t("editor.saving")}</span>}
          {pastAlwaysLocked ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Lock className="h-4 w-4" />{t("editor.pastManager")}</div>
          ) : (
          <div className="flex items-center gap-2">
            {unlockPast ? <LockOpen className="h-4 w-4 text-amber-600" /> : <Lock className="h-4 w-4 text-muted-foreground" />}
            <Label htmlFor="unlockPast" className="text-sm">{t("editor.unlockPast")}</Label>
            <Switch id="unlockPast" checked={unlockPast} onCheckedChange={onUnlockPast} />
          </div>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{tool.type === "select" ? t("editor.selectHint") : t("editor.paintHint")}</p>
    </div>
  );
};

export default ScheduleToolbar;
