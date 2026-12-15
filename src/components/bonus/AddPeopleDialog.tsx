import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Employee } from "@/types/employee";

const ALL = "__all__";

// 加入人員：只列在職、還不在這張獎金表上的員工，可依部門篩選與全選
const AddPeopleDialog = ({ open, employees, departments, existing, onClose, onAdd }: { open: boolean; employees: Employee[]; departments: string[]; existing: Set<string>; onClose: () => void; onAdd: (ids: string[]) => void }) => {
  const { t } = useTranslation(["bonus", "common"]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [dept, setDept] = useState(ALL);
  useEffect(() => { if (open) { setPicked(new Set()); setQuery(""); setDept(ALL); } }, [open]);
  const shown = useMemo(() => { const q = query.trim().toLowerCase(); return employees.filter((e) => e.active && !existing.has(e.employeeId) && (dept === ALL || e.department === dept) && (!q || `${e.name}${e.employeeId}`.toLowerCase().includes(q))); }, [employees, existing, query, dept]);
  const allShown = shown.length > 0 && shown.every((e) => picked.has(e.employeeId));
  const toggle = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{t("bonus:addDialog.title")}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input className="h-8 w-48" placeholder={t("bonus:addDialog.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
            <Select value={dept} onValueChange={setDept}>
              <SelectTrigger className="h-8 w-40"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>{t("bonus:addDialog.allDepartments")}</SelectItem>{departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
            </Select>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={allShown} onCheckedChange={(on) => setPicked((s) => { const n = new Set(s); for (const e of shown) { if (on) n.add(e.employeeId); else n.delete(e.employeeId); } return n; })} />{t("bonus:addDialog.selectShown")}</label>
          </div>
          <ul className="max-h-64 divide-y overflow-auto rounded-md border text-sm">
            {shown.map((e) => (
              <li key={e.employeeId}><label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-muted/40">
                <Checkbox checked={picked.has(e.employeeId)} onCheckedChange={(on) => toggle(e.employeeId, !!on)} />
                <span className="font-medium">{e.name}</span><span className="text-xs text-muted-foreground">{e.employeeId}</span><span className="ml-auto text-xs text-muted-foreground">{e.department}</span>
              </label></li>
            ))}
          </ul>
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{t("bonus:addDialog.selected", { count: picked.size })}</span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
              <Button disabled={picked.size === 0} onClick={() => onAdd([...picked])}>{t("bonus:addDialog.confirm")}</Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AddPeopleDialog;
