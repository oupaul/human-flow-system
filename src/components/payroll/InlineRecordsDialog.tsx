import LeaveAmountInput from "@/components/LeaveAmountInput";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiFetch } from "@/lib/apiClient";
import { leaveApi } from "@/services/leaveApi";
import { LeaveType } from "@/types/leave";
import { useLeaveAmount } from "@/lib/leaveAmount";

interface Props {
  month: string;
  employeeId: string;
  employeeName: string;
  onApplied: () => void; // 有變更時，關閉後重新計算這個月的試算
  open?: boolean; // 由外面控制開關（例如從明細的日期連結開啟）；有給時不顯示鉛筆按鈕
  onOpenChange?: (open: boolean) => void;
  focusDate?: string; // 開啟時標示涵蓋這一天的請假
}

interface LeaveRow { id: number; leaveTypeId: number; leaveType: string; leaveTypeCode: string; startDate: string; endDate: string; days: number; reason: string; source: string }
interface OvertimeRow { id: number; date: string; startTime: string; endTime: string; hours: number; compensationType: "pay" | "comp"; compHours: number | null; reason: string; source: string }
interface Records {
  period: { start: string; end: string };
  leaves: LeaveRow[];
  overtime: OvertimeRow[];
  balance: { annualLeave: number; annualLeaveUsed: number; compensatoryLeave: number; compensatoryLeaveUsed: number; sickLeave: number; sickLeaveUsed: number } | null;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

// 試算明細上的鉛筆：直接新增、修改、刪除這個人計薪區間內的請假與加班。
// 一律經過原本的核准邏輯，特休、補休餘額與薪資自動連動；有變更時關閉後自動重新計算
const InlineRecordsDialog = ({ month, employeeId, employeeName, onApplied, open: openProp, onOpenChange: onOpenChangeProp, focusDate }: Props) => {
  const { t } = useTranslation(["payroll", "common"]);
  const fmtLeave = useLeaveAmount();
  const [innerOpen, setInnerOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : innerOpen;
  const [data, setData] = useState<Records | null>(null);
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaveForm, setLeaveForm] = useState<{ id: number | null; leaveTypeId: string; startDate: string; endDate: string; days: string; reason: string } | null>(null);
  const [otForm, setOtForm] = useState<{ id: number | null; date: string; startTime: string; endTime: string; compensationType: "pay" | "comp"; reason: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await apiFetch<Records>(`/payroll/records?month=${encodeURIComponent(month)}&employeeId=${encodeURIComponent(employeeId)}`));
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorText(error) });
      setInnerOpen(false); onOpenChangeProp?.(false);
    }
  }, [month, employeeId, t, onOpenChangeProp]);

  const begin = () => {
    setData(null); setDirty(false); setLeaveForm(null); setOtForm(null);
    load();
    leaveApi.getLeaveTypes().then(setTypes).catch(() => setTypes([]));
  };
  const onOpenChange = (next: boolean) => {
    setInnerOpen(next);
    onOpenChangeProp?.(next);
    if (next && !controlled) begin();
    else if (!next && dirty) onApplied();
  };
  // 外面控制時，開啟的瞬間載入資料
  useEffect(() => { if (controlled && openProp) begin(); }, [openProp]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!open) setData(null); }, [open]);

  const call = async (action: () => Promise<unknown>) => {
    try {
      setBusy(true);
      await action();
      setDirty(true);
      setLeaveForm(null); setOtForm(null);
      await load();
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: errorText(error), duration: 8000 });
    } finally {
      setBusy(false);
    }
  };

  const send = (method: string, path: string, body: Record<string, unknown>) => apiFetch(path, { method, body: JSON.stringify({ month, employeeId, ...body }) });
  const compUnit = (code: string) => (code === "COMP" ? t("payroll:records.hours") : t("common:table.days"));

  const saveLeave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveForm) return;
    const body = { leaveTypeId: Number(leaveForm.leaveTypeId), startDate: leaveForm.startDate, endDate: leaveForm.endDate || leaveForm.startDate, days: Number(leaveForm.days), reason: leaveForm.reason };
    call(() => (leaveForm.id ? send("PUT", `/payroll/records/leave/${leaveForm.id}`, body) : send("POST", "/payroll/records/leave", body)));
  };
  const saveOvertime = (e: React.FormEvent) => {
    e.preventDefault();
    if (!otForm) return;
    const body = { date: otForm.date, startTime: otForm.startTime, endTime: otForm.endTime, compensationType: otForm.compensationType, reason: otForm.reason };
    call(() => (otForm.id ? send("PUT", `/payroll/records/overtime/${otForm.id}`, body) : send("POST", "/payroll/records/overtime", body)));
  };

  const balance = data?.balance;
  const annualLeft = balance ? balance.annualLeave - balance.annualLeaveUsed : 0;
  const compLeft = balance ? balance.compensatoryLeave - balance.compensatoryLeaveUsed : 0;
  const period = data?.period;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {!controlled && <button type="button" title={t("payroll:records.edit")} onClick={() => onOpenChange(true)} className="ml-1 inline-flex align-middle text-muted-foreground hover:text-primary"><Pencil className="h-3 w-3" /></button>}
      <DialogContent className="max-h-[90vh] max-w-3xl">
        <DialogHeader>
          <DialogTitle>{employeeName} · {t("payroll:records.title", { month })}</DialogTitle>
          <DialogDescription>{t("payroll:records.hint")}</DialogDescription>
        </DialogHeader>
        {!data ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : (
          <div className="space-y-5">
            <div className="flex flex-wrap gap-4 rounded-md border bg-muted/30 p-2 text-sm">
              <span>{t("payroll:records.period", { start: period?.start, end: period?.end })}</span>
              <span>{t("payroll:records.annualLeft", { amount: fmtLeave(annualLeft) })}</span>
              <span>{t("payroll:records.compLeft", { amount: fmtLeave(compLeft, true) })}</span>
            </div>

            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">{t("payroll:records.leaveTitle")}</h4>
                <Button size="sm" variant="outline" disabled={busy || !!leaveForm} onClick={() => setLeaveForm({ id: null, leaveTypeId: "", startDate: period?.start ?? "", endDate: "", days: "1", reason: "" })}>{t("common:actions.add")}</Button>
              </div>
              <div className="rounded-md border">
                <Table>
                  <TableHeader><TableRow><TableHead>{t("common:table.date")}</TableHead><TableHead>{t("payroll:detail.leaveType")}</TableHead><TableHead>{t("common:table.days")}</TableHead><TableHead /><TableHead /></TableRow></TableHeader>
                  <TableBody>
                    {data.leaves.length === 0 ? <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{t("common:common.none")}</TableCell></TableRow> : data.leaves.map((l) => (
                      <TableRow key={l.id} className={focusDate && l.startDate <= focusDate && focusDate <= l.endDate ? "bg-amber-50" : ""}>
                        <TableCell>{l.startDate}{l.endDate !== l.startDate ? ` ~ ${l.endDate}` : ""}</TableCell>
                        <TableCell>{l.leaveType}</TableCell>
                        <TableCell>{fmtLeave(l.days, l.leaveTypeCode === "COMP")}</TableCell>
                        <TableCell>{l.source !== "system" && <Badge variant="outline">{t(`payroll:records.source.${l.source}`, { defaultValue: l.source })}</Badge>}</TableCell>
                        <TableCell className="space-x-1 text-right">
                          <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} onClick={() => setLeaveForm({ id: l.id, leaveTypeId: String(l.leaveTypeId), startDate: l.startDate, endDate: l.endDate, days: String(l.days), reason: l.reason })}><Pencil className="h-3 w-3" /></Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} onClick={() => call(() => send("DELETE", `/payroll/records/leave/${l.id}`, {}))}><Trash2 className="h-3 w-3" /></Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {leaveForm && (
                <form onSubmit={saveLeave} className="flex flex-wrap items-end gap-2 rounded-md border p-2">
                  <div className="space-y-1"><Label>{t("payroll:detail.leaveType")}</Label>
                    <Select value={leaveForm.leaveTypeId} onValueChange={(v) => setLeaveForm({ ...leaveForm, leaveTypeId: v })}>
                      <SelectTrigger className="w-36"><SelectValue placeholder={t("payroll:records.pickType")} /></SelectTrigger>
                      <SelectContent>{types.map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name}</SelectItem>)}</SelectContent>
                    </Select></div>
                  <div className="space-y-1"><Label>{t("payroll:records.start")}</Label><Input required type="date" min={period?.start} max={period?.end} value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} /></div>
                  <div className="space-y-1"><Label>{t("payroll:records.end")}</Label><Input type="date" value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} /></div>
                  <div className="space-y-1"><Label>{t("payroll:records.daysOrHours")}</Label><LeaveAmountInput value={leaveForm.days} isHours={types.find((x) => String(x.id) === leaveForm.leaveTypeId)?.code === "COMP"} onChange={(n) => setLeaveForm((f) => (f ? { ...f, days: String(n) } : f))} /></div>
                  <Button type="submit" size="sm" disabled={busy || !leaveForm.leaveTypeId}>{t("common:actions.save")}</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setLeaveForm(null)}>{t("common:actions.cancel")}</Button>
                </form>
              )}
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">{t("payroll:records.overtimeTitle")}</h4>
                <Button size="sm" variant="outline" disabled={busy || !!otForm} onClick={() => setOtForm({ id: null, date: period?.start ?? "", startTime: "18:00", endTime: "20:00", compensationType: "pay", reason: "" })}>{t("common:actions.add")}</Button>
              </div>
              <div className="rounded-md border">
                <Table>
                  <TableHeader><TableRow><TableHead>{t("common:table.date")}</TableHead><TableHead>{t("payroll:records.time")}</TableHead><TableHead>{t("common:table.hours")}</TableHead><TableHead>{t("payroll:records.compType")}</TableHead><TableHead /><TableHead /></TableRow></TableHeader>
                  <TableBody>
                    {data.overtime.length === 0 ? <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{t("common:common.none")}</TableCell></TableRow> : data.overtime.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell>{o.date}</TableCell>
                        <TableCell>{o.startTime}-{o.endTime}</TableCell>
                        <TableCell>{o.hours}</TableCell>
                        <TableCell>{o.compensationType === "comp" ? t("payroll:records.comp", { hours: o.compHours ?? o.hours }) : t("payroll:records.pay")}</TableCell>
                        <TableCell>{o.source !== "system" && <Badge variant="outline">{t(`payroll:records.source.${o.source}`, { defaultValue: o.source })}</Badge>}</TableCell>
                        <TableCell className="space-x-1 text-right">
                          <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} onClick={() => setOtForm({ id: o.id, date: o.date, startTime: o.startTime, endTime: o.endTime, compensationType: o.compensationType, reason: o.reason })}><Pencil className="h-3 w-3" /></Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} onClick={() => call(() => send("DELETE", `/payroll/records/overtime/${o.id}`, {}))}><Trash2 className="h-3 w-3" /></Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {otForm && (
                <form onSubmit={saveOvertime} className="flex flex-wrap items-end gap-2 rounded-md border p-2">
                  <div className="space-y-1"><Label>{t("common:table.date")}</Label><Input required type="date" min={period?.start} max={period?.end} value={otForm.date} onChange={(e) => setOtForm({ ...otForm, date: e.target.value })} /></div>
                  <div className="space-y-1"><Label>{t("payroll:records.start")}</Label><Input required type="time" value={otForm.startTime} onChange={(e) => setOtForm({ ...otForm, startTime: e.target.value })} /></div>
                  <div className="space-y-1"><Label>{t("payroll:records.end")}</Label><Input required type="time" value={otForm.endTime} onChange={(e) => setOtForm({ ...otForm, endTime: e.target.value })} /></div>
                  <div className="space-y-1"><Label>{t("payroll:records.compType")}</Label>
                    <Select value={otForm.compensationType} onValueChange={(v) => setOtForm({ ...otForm, compensationType: v as "pay" | "comp" })}>
                      <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="pay">{t("payroll:records.pay")}</SelectItem><SelectItem value="comp">{t("payroll:records.compOption")}</SelectItem></SelectContent>
                    </Select></div>
                  <Button type="submit" size="sm" disabled={busy}>{t("common:actions.save")}</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setOtForm(null)}>{t("common:actions.cancel")}</Button>
                </form>
              )}
            </section>
            <p className="text-xs text-muted-foreground">{t("payroll:records.footer")}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default InlineRecordsDialog;
