import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermissions } from "@/hooks/usePermissions";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { payslipApi } from "@/services/payslipApi";
import PayslipMailDialog from "@/components/payroll/PayslipMailDialog";
import { PayslipStatus } from "@/types/payslip";

// 發布薪資單（鎖定後才能發布）：發布時通知員工（信裡不含金額）、可撤回、可看誰看過
const PublishPayslipsPanel = ({ month }: { month: string }) => {
  const { t } = useTranslation(["payroll", "common"]);
  const { can } = usePermissions();
  const [status, setStatus] = useState<PayslipStatus | null>(null);
  const [dialog, setDialog] = useState<"publish" | "views" | "mail" | null>(null);
  const [payDate, setPayDate] = useState("");
  const [onlyPicked, setOnlyPicked] = useState(false);   // 試行發布：只發布給勾選的人
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await payslipApi.status(month)); } catch { setStatus(null); }
  }, [month]);
  useEffect(() => { load(); }, [load]);

  const act = async (action: () => Promise<unknown>, success: string) => {
    try { setBusy(true); await action(); toast.success(success); setDialog(null); await load(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setBusy(false); }
  };
  const published = !!status?.publishedAt;
  const trial = published && !!status?.targets;   // 試行發布中：只有名單內的人看得到

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-2 text-sm">
      <span className="font-medium">{t("payroll:payslip.publishTitle")}</span>
      {published ? (
        <>
          <Badge>{trial ? t("payroll:payslip.publishedTrial", { date: String(status?.publishedAt).slice(0, 10), count: status?.targets?.length ?? 0 }) : t("payroll:payslip.published", { date: String(status?.publishedAt).slice(0, 10) })}</Badge>
          {status?.payDate && <span className="text-xs text-muted-foreground">{t("payroll:payslip.payDate", { date: status.payDate })}</span>}
          <Button size="sm" variant="outline" onClick={() => setDialog("views")}>{t("payroll:payslip.viewStatus")}</Button>
          {can("payroll.payslipMail") && <Button size="sm" variant="outline" onClick={() => setDialog("mail")}>{t("payroll:payslip.mail.open")}</Button>}
          {trial && can("payroll.edit") && <Button size="sm" onClick={() => { setPayDate(status?.payDate ?? ""); setOnlyPicked(false); setPicked(new Set()); setDialog("publish"); }}>{t("payroll:payslip.publishAll")}</Button>}
          {can("payroll.edit") && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => payslipApi.unpublish(month), t("payroll:payslip.unpublished"))}>{t("payroll:payslip.unpublish")}</Button>}
        </>
      ) : (
        <>
          <Badge variant="outline">{t("payroll:payslip.notPublished")}</Badge>
          {can("payroll.edit") && <Button size="sm" onClick={() => { setPayDate(""); setOnlyPicked(false); setPicked(new Set()); setDialog("publish"); }}>{t("payroll:payslip.publish")}</Button>}
        </>
      )}

      <Dialog open={dialog === "publish"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("payroll:payslip.publishDialogTitle", { month })}</DialogTitle>
            <DialogDescription>{t("payroll:payslip.publishDialogBody")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1"><Label>{t("payroll:payslip.payDateLabel")}</Label><Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></div>
          {!trial && (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm"><Checkbox checked={onlyPicked} onCheckedChange={(v) => setOnlyPicked(v === true)} />{t("payroll:payslip.onlyPicked")}</label>
              {onlyPicked && (
                <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
                  {(status?.rows ?? []).map((r) => (
                    <label key={r.employeeId} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={picked.has(r.employeeId)} onCheckedChange={(v) => setPicked((s) => { const n = new Set(s); if (v === true) n.add(r.employeeId); else n.delete(r.employeeId); return n; })} />
                      {r.employeeName}<span className="text-xs text-muted-foreground">{r.employeeId}</span>
                    </label>
                  ))}
                </div>
              )}
              {onlyPicked && <p className="text-xs text-muted-foreground">{t("payroll:payslip.onlyPickedHint", { count: picked.size })}</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy || (onlyPicked && picked.size === 0)} onClick={() => act(async () => { const r = await payslipApi.publish(month, payDate, onlyPicked ? [...picked] : undefined); toast.info(t("payroll:payslip.notifiedInfo", { sent: r.notified, total: r.recipients })); }, t("payroll:payslip.publishedDone"))}>{t("payroll:payslip.publish")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PayslipMailDialog month={month} open={dialog === "mail"} onClose={() => setDialog(null)} />

      <Dialog open={dialog === "views"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{t("payroll:payslip.viewStatusTitle", { month })}</DialogTitle><DialogDescription>{t("payroll:payslip.viewStatusHint")}</DialogDescription></DialogHeader>
          <Table>
            <TableHeader><TableRow><TableHead>{t("payroll:payslip.employee")}</TableHead><TableHead className="text-right">{t("payroll:payslip.viewCount")}</TableHead><TableHead>{t("payroll:payslip.lastViewed")}</TableHead></TableRow></TableHeader>
            <TableBody>
              {(status?.rows ?? []).map((r) => (
                <TableRow key={r.employeeId}>
                  <TableCell>{r.employeeName}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.views}</TableCell>
                  <TableCell className="text-xs">{r.lastViewedAt ? String(r.lastViewedAt).replace("T", " ").slice(0, 16) : <span className="text-amber-700">{t("payroll:payslip.notViewed")}</span>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default PublishPayslipsPanel;
