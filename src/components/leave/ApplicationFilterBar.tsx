import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApplicationFilters, defaultFilters, effectiveFrom, PAGE_SIZE } from "@/hooks/useApplicationSearch";
import { LeaveType } from "@/types/leave";

interface Props {
  filters: ApplicationFilters;
  onChange: (next: ApplicationFilters) => void;
  total: number;
  departments: string[];
  leaveTypes?: LeaveType[]; // 只有請假申請有假別篩選
  onExport: () => void;
  showEmployeeFilters: boolean; // 員工只看自己的，不需要員工與部門篩選
}

// 請假與加班申請共用的篩選列與分頁：狀態（預設待審）、員工、部門、假別、日期；沒指定日期時待審不限日期，其他狀態只看最近 3 個月
const ApplicationFilterBar = ({ filters, onChange, total, departments, leaveTypes, onExport, showEmployeeFilters }: Props) => {
  const { t } = useTranslation(["leaveManagement", "common"]);
  const set = (patch: Partial<ApplicationFilters>) => onChange({ ...filters, page: 1, ...patch });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const isDefault = JSON.stringify({ ...filters, page: 1 }) === JSON.stringify(defaultFilters());

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <Select value={filters.status} onValueChange={(v) => set({ status: v as ApplicationFilters["status"] })}>
          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="pending">{t("common:status.pending")}</SelectItem>
            <SelectItem value="approved">{t("common:status.approved")}</SelectItem>
            <SelectItem value="rejected">{t("common:status.rejected")}</SelectItem>
            <SelectItem value="cancelled">{t("common:status.cancelled")}</SelectItem>
            <SelectItem value="all">{t("leaveManagement:filters.allStatus")}</SelectItem>
          </SelectContent>
        </Select>
        {showEmployeeFilters && (
          <>
            <Input className="w-48" value={filters.q} placeholder={t("leaveManagement:filters.searchPlaceholder")} onChange={(e) => set({ q: e.target.value })} />
            <Select value={filters.department || "__all"} onValueChange={(v) => set({ department: v === "__all" ? "" : v })}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all">{t("leaveManagement:filters.allDepartments")}</SelectItem>
                {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
              </SelectContent>
            </Select>
          </>
        )}
        {leaveTypes && (
          <Select value={filters.leaveTypeId || "__all"} onValueChange={(v) => set({ leaveTypeId: v === "__all" ? "" : v })}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">{t("leaveManagement:filters.allTypes")}</SelectItem>
              {leaveTypes.map((lt) => <SelectItem key={lt.id} value={String(lt.id)}>{lt.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Input className="w-40" type="date" value={filters.from} title={t("leaveManagement:filters.from")} placeholder={effectiveFrom(filters)} onChange={(e) => set({ from: e.target.value })} />
        <span className="pb-2 text-sm text-muted-foreground">～</span>
        <Input className="w-40" type="date" value={filters.to} title={t("leaveManagement:filters.to")} onChange={(e) => set({ to: e.target.value })} />
        {!isDefault && <Button variant="ghost" size="sm" onClick={() => onChange(defaultFilters())}>{t("leaveManagement:filters.reset")}</Button>}
        <Button variant="outline" size="sm" className="ml-auto" onClick={onExport} disabled={total === 0}><Download className="mr-1 h-4 w-4" />{t("common:actions.export")}</Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{t("leaveManagement:filters.count", { count: total })}{!filters.from && <span className="ml-2">{t(filters.status === "pending" ? "leaveManagement:filters.rangeHintPending" : "leaveManagement:filters.rangeHint", { from: effectiveFrom(filters) })}</span>}</span>
        {pages > 1 && (
          <span className="flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={filters.page <= 1} onClick={() => onChange({ ...filters, page: filters.page - 1 })}>{t("leaveManagement:filters.prev")}</Button>
            {t("leaveManagement:filters.page", { page: filters.page, pages })}
            <Button size="sm" variant="outline" disabled={filters.page >= pages} onClick={() => onChange({ ...filters, page: filters.page + 1 })}>{t("leaveManagement:filters.next")}</Button>
          </span>
        )}
      </div>
    </div>
  );
};

export default ApplicationFilterBar;
