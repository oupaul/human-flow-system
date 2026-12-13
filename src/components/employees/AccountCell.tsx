import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { attendanceAccountApi } from "@/services/attendanceAccountApi";
import { Employee } from "@/types/employee";

interface Props {
  employee: Employee;
  canEdit: boolean;
  onChanged?: () => void;
}

// 員工列表上的考勤帳號：點一下直接修改（Enter 或離開欄位儲存，清空即清除）。
// 出勤來源是外部匯入卻沒有帳號的，標紅色「未設定」，匯入時才對得上
const AccountCell = ({ employee, canEdit, onChanged }: Props) => {
  const { t } = useTranslation(["employees", "common"]);
  const current = employee.attendanceAccount ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(current);
  useEffect(() => setDraft(current), [current]);

  const save = async () => {
    setEditing(false);
    if (draft.trim() === current) return;
    try {
      await attendanceAccountApi.setOne(employee.employeeId, draft.trim());
      toast.success(t("common:common.saveSuccess"));
      onChanged?.();
    } catch (error) {
      setDraft(current);
      toast.error(t("common:common.saveFailed"), { description: error instanceof Error ? error.message : undefined });
    }
  };

  if (editing) {
    return (
      <Input autoFocus className="h-7 w-32 font-mono text-xs" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { setDraft(current); setEditing(false); } }} />
    );
  }
  const missing = !current && employee.attendanceSource !== "system" && employee.attendanceSource !== "none" && employee.attendanceSource !== "door" && employee.active;
  const content = current
    ? <span className="font-mono text-xs">{current}</span>
    : missing ? <span className="text-xs font-medium text-red-600">{t("employees:table.accountMissing")}</span> : <span className="text-muted-foreground">—</span>;
  return canEdit
    ? <button type="button" title={t("employees:table.accountEdit")} className="rounded px-1 text-left hover:bg-muted" onClick={() => setEditing(true)}>{content}</button>
    : content;
};

export default AccountCell;
