import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { bonusApi } from "@/services/bonusApi";
import { defaultPayoutMonth } from "@/types/bonus";
import { Employee } from "@/types/employee";

const NONE = "__none__";
const nowYear = Number(new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).slice(0, 4));

// 新增獎金表：年度、季別（發放月份依公司規定自動帶入）、獎金池，可順便帶入某部門的在職員工
const CreateDialog = ({ open, employees, departments, onClose, onCreated }: { open: boolean; employees: Employee[]; departments: string[]; onClose: () => void; onCreated: (id: number) => void }) => {
  const { t } = useTranslation(["bonus", "common"]);
  const [year, setYear] = useState(nowYear);
  const [quarter, setQuarter] = useState(1);
  const [payout, setPayout] = useState("");
  const [payoutTouched, setPayoutTouched] = useState(false);
  const [pool, setPool] = useState("");
  const [redistribute, setRedistribute] = useState(true);
  const [note, setNote] = useState("");
  const [dept, setDept] = useState(NONE);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setYear(nowYear); setQuarter(1); setPayoutTouched(false); setPool(""); setRedistribute(true); setNote(""); setDept(NONE); } }, [open]);
  useEffect(() => { if (!payoutTouched) setPayout(defaultPayoutMonth(year, quarter)); }, [year, quarter, payoutTouched]);

  const save = async () => {
    try {
      setBusy(true);
      const employeeIds = dept === NONE ? [] : employees.filter((e) => e.active && e.department === dept).map((e) => e.employeeId);
      const r = await bonusApi.create({ year, quarter, payoutMonth: payout, poolAmount: Number(pool || 0), redistribute, note, employeeIds });
      toast.success(t("bonus:create.saved")); onCreated(r.sheet.id);
    } catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{t("bonus:create.title")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1"><Label>{t("bonus:create.year")}</Label><Input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} /></div>
            <div className="space-y-1">
              <Label>{t("bonus:create.quarter")}</Label>
              <Select value={String(quarter)} onValueChange={(v) => setQuarter(Number(v))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{[1, 2, 3, 4].map((q) => <SelectItem key={q} value={String(q)}>Q{q}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label>{t("bonus:create.payout")}</Label><Input type="month" value={payout} onChange={(e) => { setPayout(e.target.value); setPayoutTouched(true); }} /></div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">{t("bonus:create.payoutHint")}</p>
          <div className="space-y-1"><Label>{t("bonus:create.pool")}</Label><Input type="number" min={0} step={1} value={pool} onChange={(e) => setPool(e.target.value)} /></div>
          <label className="flex items-start gap-2 text-sm"><Checkbox checked={redistribute} onCheckedChange={(on) => setRedistribute(!!on)} className="mt-0.5" /><span>{t("bonus:create.redistribute")}<span className="block text-xs text-muted-foreground">{t("bonus:create.redistributeHint")}</span></span></label>
          <div className="space-y-1">
            <Label>{t("bonus:create.department")}</Label>
            <Select value={dept} onValueChange={setDept}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={NONE}>{t("bonus:create.allEngineers")}</SelectItem>{departments.map((d) => <SelectItem key={d} value={d}>{t("bonus:create.byDepartment", { dept: d })}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>{t("bonus:create.note")}</Label><Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy || !payout || !year} onClick={save}>{t("bonus:create.save")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default CreateDialog;
