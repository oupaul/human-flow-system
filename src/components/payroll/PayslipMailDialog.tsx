import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AlertTriangle, Mail, RefreshCw, Send } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { payslipApi } from "@/services/payslipApi";
import { MailPreview, MailRow, MailState } from "@/types/payslip";

const TONE: Record<MailState, string> = {
  ready: "border-blue-300 bg-blue-50 text-blue-800",
  sent: "border-green-300 bg-green-50 text-green-800",
  failed: "border-red-300 bg-red-50 text-red-800",
  queued: "border-slate-300 bg-slate-50 text-slate-700",
  noEmail: "border-amber-300 bg-amber-50 text-amber-800",
  badDomain: "border-amber-300 bg-amber-50 text-amber-800",
  notPublished: "border-slate-300 bg-slate-50 text-slate-600",
  noPassword: "border-amber-300 bg-amber-50 text-amber-800",
  inactive: "border-slate-300 bg-slate-50 text-slate-600",
};
const ORDER: MailState[] = ["ready", "failed", "queued", "sent", "noPassword", "notPublished", "badDomain", "noEmail", "inactive"];

// 以 email 寄送加密 PDF 薪資單：預覽收件名單、寄測試信給自己、逐人寄送（背景執行，畫面定時更新進度）、重寄失敗的
const PayslipMailDialog = ({ month, open, onClose }: { month: string; open: boolean; onClose: () => void }) => {
  const { t } = useTranslation(["payroll", "common"]);
  const [data, setData] = useState<MailPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ ids?: string[]; resend?: boolean; count: number; sent?: number } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [testResult, setTestResult] = useState<{ sentTo: string; password: string | null; usedOwnPassword?: boolean } | null>(null);

  const load = useCallback(async () => {
    try { setData(await payslipApi.mailPreview(month)); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [month]);
  useEffect(() => { if (open) load(); }, [open, load]);
  // 寄送中（或有排隊）時每 2 秒更新進度
  const inProgress = !!data && (data.running || (data.counts.queued ?? 0) > 0);
  useEffect(() => {
    if (!open || !inProgress) return;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [open, inProgress, load]);

  const counts = data?.counts ?? {};
  const sendable = (counts.ready ?? 0) + (counts.failed ?? 0);
  const act = async (action: () => Promise<unknown>) => {
    try { setBusy(true); await action(); await load(); }
    catch (e) { toast.error(t("common:common.operationFailed"), { description: e instanceof Error ? e.message : undefined }); }
    finally { setBusy(false); }
  };
  const send = (ids?: string[], resend = false) => act(async () => {
    const r = await payslipApi.mailSend(month, { employeeIds: ids, resend });
    toast.success(t("payroll:payslip.mail.started", { count: r.queued }));
    setPicked(new Set());
  });
  const rowLabel = (r: MailRow) => r.state === "sent" ? `${t("payroll:payslip.mail.state.sent")} ${r.sentAt ?? ""}` : t(`payroll:payslip.mail.state.${r.state}`);
  const rows = [...(data?.rows ?? [])].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.employeeId.localeCompare(b.employeeId));
  const blocked = data && (!data.enabled || !data.smtpReady || !data.domainsConfigured);
  // 可以勾選的人：沒寄過、失敗、已寄出（補發）；沒有 email、網域不符等要先補資料的人不能勾
  const pickable = rows.filter((r) => ["ready", "failed", "sent"].includes(r.state));
  const pickedRows = pickable.filter((r) => picked.has(r.employeeId));
  const canPick = !blocked && !inProgress;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Mail className="h-5 w-5" />{t("payroll:payslip.mail.title", { month })}</DialogTitle>
          <DialogDescription>{t("payroll:payslip.mail.intro")}</DialogDescription>
        </DialogHeader>

        {error && <p className="text-sm text-red-600">{error}</p>}
        {data && blocked && (
          <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              {!data.enabled && <p>{t("payroll:payslip.mail.notEnabled")}</p>}
              {data.enabled && !data.domainsConfigured && <p>{t("payroll:payslip.mail.noDomains")}</p>}
              {data.enabled && !data.smtpReady && <p>{t("payroll:payslip.mail.noSmtp")}</p>}
            </div>
          </div>
        )}

        {data && (
          <>
            <div className="flex flex-wrap gap-2 text-xs">
              {ORDER.filter((s) => (counts[s] ?? 0) > 0).map((s) => <Badge key={s} variant="outline" className={TONE[s]}>{t(`payroll:payslip.mail.state.${s}`)} {counts[s]}</Badge>)}
              {inProgress && <Badge variant="outline" className="gap-1"><RefreshCw className="h-3 w-3 animate-spin" />{t("payroll:payslip.mail.running")}</Badge>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={busy || !!blocked} onClick={() => act(async () => { setTestResult(await payslipApi.mailTest()); })}>{t("payroll:payslip.mail.test")}</Button>
              <Button disabled={busy || !!blocked || inProgress || sendable === 0} onClick={() => setConfirm({ count: sendable })}><Send className="mr-2 h-4 w-4" />{t("payroll:payslip.mail.sendReady", { count: sendable })}</Button>
              <Button variant="secondary" disabled={busy || !canPick || pickedRows.length === 0} onClick={() => setConfirm({ ids: pickedRows.map((r) => r.employeeId), resend: true, count: pickedRows.length, sent: pickedRows.filter((r) => r.state === "sent").length })}><Send className="mr-2 h-4 w-4" />{t("payroll:payslip.mail.sendSelected", { count: pickedRows.length })}</Button>
              <Button variant="outline" disabled={busy || !!blocked || inProgress || (counts.failed ?? 0) === 0} onClick={() => send(rows.filter((r) => r.state === "failed").map((r) => r.employeeId), false)}>{t("payroll:payslip.mail.retryFailed", { count: counts.failed ?? 0 })}</Button>
              <Button variant="ghost" size="sm" onClick={load}><RefreshCw className="mr-1 h-4 w-4" />{t("payroll:payslip.mail.refresh")}</Button>
            </div>
            {testResult && (
              <div className="rounded-md border border-blue-300 bg-blue-50 p-3 text-sm text-blue-900">
                <p>{t("payroll:payslip.mail.testSent", { to: testResult.sentTo })}</p>
                {testResult.password
                  ? <p className="mt-1">{t("payroll:payslip.mail.testPassword")}<code className="ml-1 rounded bg-white px-1.5 py-0.5 font-mono">{testResult.password}</code></p>
                  : <p className="mt-1">{t("payroll:payslip.mail.testOwnPassword")}</p>}
              </div>
            )}
            <div className="max-h-[45vh] overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8"><Checkbox aria-label={t("payroll:payslip.mail.selectAll")} disabled={!canPick || pickable.length === 0} checked={pickable.length > 0 && pickedRows.length === pickable.length} onCheckedChange={(v) => setPicked(v === true ? new Set(pickable.map((r) => r.employeeId)) : new Set())} /></TableHead>
                    <TableHead>{t("payroll:payslip.employee")}</TableHead>
                    <TableHead>{t("payroll:payslip.mail.email")}</TableHead>
                    <TableHead>{t("payroll:payslip.mail.status")}</TableHead>
                    <TableHead className="text-right">{t("common:table.actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.employeeId}>
                      <TableCell className="w-8">{["ready", "failed", "sent"].includes(r.state) && <Checkbox disabled={!canPick} checked={picked.has(r.employeeId)} onCheckedChange={() => setPicked((s) => { const n = new Set(s); if (n.has(r.employeeId)) n.delete(r.employeeId); else n.add(r.employeeId); return n; })} />}</TableCell>
                      <TableCell className="font-medium">{r.name}<span className="ml-1 text-xs text-muted-foreground">{r.employeeId}</span></TableCell>
                      <TableCell className="text-xs">{r.email ?? ""}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={TONE[r.state]}>{rowLabel(r)}</Badge>
                        {r.reason && r.state !== "sent" && <p className="mt-0.5 max-w-xs break-all text-xs text-muted-foreground">{r.reason}</p>}
                      </TableCell>
                      <TableCell className="text-right">
                        {["sent", "failed", "ready"].includes(r.state) && (
                          <Button size="sm" variant="ghost" disabled={busy || !!blocked || inProgress} onClick={() => setConfirm({ ids: [r.employeeId], resend: true, count: 1 })}>{r.state === "sent" ? t("payroll:payslip.mail.resend") : t("payroll:payslip.mail.sendOne")}</Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">{t("payroll:payslip.mail.footer")}</p>
          </>
        )}

        <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("payroll:payslip.mail.confirmTitle", { count: confirm?.count ?? 0 })}</AlertDialogTitle>
              <AlertDialogDescription>{t("payroll:payslip.mail.confirmBody")}{!!confirm?.sent && ` ${t("payroll:payslip.mail.confirmResendNote", { count: confirm.sent })}`}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
              <AlertDialogAction onClick={() => { const c = confirm; setConfirm(null); if (c) send(c.ids, !!c.resend); }}>{t("payroll:payslip.mail.confirmSend")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
};

export default PayslipMailDialog;
