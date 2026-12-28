import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, Plus, Send, Trash2, Upload, Undo2, XCircle } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { usePermissions } from "@/hooks/usePermissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import AddPeopleDialog from "@/components/bonus/AddPeopleDialog";
import GenericImportPanel from "@/components/imports/GenericImportPanel";
import { bonusApi, RowInput } from "@/services/bonusApi";
import { BonusDetail, BonusRow } from "@/types/bonus";
import { Employee } from "@/types/employee";

const money = (n: number) => n.toLocaleString();
const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

// 一列：評比與額外獎勵可直接修改，離開欄位就儲存並重新試算；不發要填原因
const Row = ({ row, locked, onSave, onRemove }: { row: BonusRow; locked: boolean; onSave: (input: RowInput) => void; onRemove: () => void }) => {
  const { t } = useTranslation("bonus");
  const [ratio, setRatio] = useState(row.ratio === null ? "" : String(row.ratio));
  const [extra, setExtra] = useState(row.extraAmount ? String(row.extraAmount) : "");
  const [extraNote, setExtraNote] = useState(row.extraNote ?? "");
  const [reason, setReason] = useState(row.excludeReason ?? "");
  useEffect(() => { setRatio(row.ratio === null ? "" : String(row.ratio)); setExtra(row.extraAmount ? String(row.extraAmount) : ""); setExtraNote(row.extraNote ?? ""); setReason(row.excludeReason ?? ""); }, [row]);
  const build = (over: Partial<RowInput> = {}): RowInput => ({ ratio: ratio === "" ? null : Number(ratio), extraAmount: Number(extra || 0), extraNote, excluded: row.excluded, excludeReason: reason, ...over });
  const dirty = (ratio === "" ? null : Number(ratio)) !== row.ratio || Number(extra || 0) !== row.extraAmount || extraNote !== (row.extraNote ?? "") || reason !== (row.excludeReason ?? "");
  const commit = () => { if (dirty) onSave(build()); };
  return (
    <TableRow className={!row.eligible && row.reason !== "noRatio" ? "text-muted-foreground" : ""}>
      <TableCell><span className="font-medium">{row.employeeName}</span> <span className="text-xs text-muted-foreground">{row.employeeId}</span>{row.department && <span className="block text-xs text-muted-foreground">{row.department}</span>}</TableCell>
      <TableCell className="w-28">{locked ? <span className="tabular-nums">{row.ratio ?? "—"}</span> : <Input className="h-8 w-24 tabular-nums" type="number" min={0} step="any" value={ratio} onChange={(e) => setRatio(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />}</TableCell>
      <TableCell className="tabular-nums">{row.eligible ? `${(row.share * 100).toFixed(2)}%` : "—"}</TableCell>
      <TableCell className="tabular-nums">{money(row.baseAmount)}</TableCell>
      <TableCell className="w-60">{locked ? <span className="tabular-nums">{row.extraAmount ? `${money(row.extraAmount)}${row.extraNote ? ` · ${row.extraNote}` : ""}` : "—"}</span> : (
        <div className="flex gap-1"><Input className="h-8 w-24 tabular-nums" type="number" min={0} step={1} value={extra} onChange={(e) => setExtra(e.target.value)} onBlur={commit} /><Input className="h-8 flex-1" placeholder={t("detail.extraNote")} maxLength={255} value={extraNote} onChange={(e) => setExtraNote(e.target.value)} onBlur={commit} /></div>)}</TableCell>
      <TableCell className="text-right font-semibold tabular-nums">{money(row.finalAmount)}</TableCell>
      <TableCell className="text-xs">
        {row.reason && <Badge variant={row.reason === "noRatio" ? "outline" : "secondary"}>{t(`reason.${row.reason}`)}</Badge>}
        {row.excluded && !locked && <Input className="mt-1 h-7" placeholder={t("detail.excludeReason")} maxLength={255} value={reason} onChange={(e) => setReason(e.target.value)} onBlur={commit} />}
        {row.excluded && locked && row.excludeReason && <span className="block">{row.excludeReason}</span>}
      </TableCell>
      <TableCell className="whitespace-nowrap text-right">
        {!locked && (<>
          <label className="mr-2 inline-flex items-center gap-1 text-xs"><Checkbox checked={row.excluded} onCheckedChange={(on) => onSave(build({ excluded: !!on, excludeReason: on ? reason : "" }))} />{t("detail.exclude")}</label>
          <Button size="icon" variant="ghost" title={t("detail.removeRow")} onClick={onRemove}><Trash2 className="h-4 w-4 text-hrms-danger" /></Button>
        </>)}
      </TableCell>
    </TableRow>
  );
};

// 一張獎金表的明細：獎金池與合計、每人的評比與額外獎勵、匯入、核定與取消核定
const SheetDetail = ({ data, employees, departments, onChange, onBack }: { data: BonusDetail; employees: Employee[]; departments: string[]; onChange: (d: BonusDetail | null) => void; onBack: () => void }) => {
  const { t } = useTranslation(["bonus", "common"]);
  const { can } = usePermissions();   // 核定、退回、重新開放可被管理員收回（績效獎金的核定權限）
  const { sheet, rows, totals } = data;
  const review = data.review;
  const approved = sheet.status === "approved";
  const locked = sheet.status !== "draft"; // 送審中與已核定都不能編輯
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [returning, setReturning] = useState<string | null>(null);
  const [pool, setPool] = useState(String(sheet.poolAmount));
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setPool(String(sheet.poolAmount)), [sheet.poolAmount]);

  const act = async (fn: () => Promise<BonusDetail | { message: string }>, success?: string, clear = false) => {
    try { const r = await fn(); if (success) toast.success(success); onChange(clear ? null : (r as BonusDetail)); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
  };
  const poolOk = totals.unallocated === 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" />{t("detail.back")}</Button>
        <h2 className="text-xl font-bold">{sheet.name}</h2>
        <Badge variant={approved ? "default" : sheet.status === "pending_review" ? "secondary" : "outline"}>{t(`status.${sheet.status}`)}</Badge>
        {sheet.status === "pending_review" && sheet.submittedAt && <span className="text-xs text-muted-foreground">{t("detail.submittedBy", { by: sheet.submittedBy, at: String(sheet.submittedAt).replace("T", " ").slice(0, 16) })}</span>}
        {approved && sheet.approvedAt && <span className="text-xs text-muted-foreground">{t("detail.approvedBy", { by: sheet.approvedBy, at: String(sheet.approvedAt).replace("T", " ").slice(0, 16) })}</span>}
        <div className="ml-auto flex gap-2">
          {!locked && <Button variant="outline" onClick={() => setImporting(true)}><Upload className="mr-1 h-4 w-4" />{t("detail.import")}</Button>}
          {!locked && <Button variant="outline" onClick={() => setAdding(true)}><Plus className="mr-1 h-4 w-4" />{t("detail.addPeople")}</Button>}
          {can("payroll.bonusApprove") && review?.directApprove && <Button disabled={totals.total <= 0} onClick={() => setConfirmApprove(true)}><CheckCircle2 className="mr-1 h-4 w-4" />{t("detail.approve")}</Button>}
          {review?.canSubmit && <Button disabled={totals.total <= 0} onClick={() => setConfirmSubmit(true)}><Send className="mr-1 h-4 w-4" />{t("detail.submit")}</Button>}
          {sheet.status === "pending_review" && review?.canWithdraw && <Button variant="outline" onClick={() => act(() => bonusApi.withdraw(sheet.id), t("detail.withdrawn"))}><Undo2 className="mr-1 h-4 w-4" />{t("detail.withdraw")}</Button>}
          {can("payroll.bonusApprove") && sheet.status === "pending_review" && review?.canReview && <Button variant="outline" onClick={() => setReturning("")}><XCircle className="mr-1 h-4 w-4" />{t("detail.return")}</Button>}
          {can("payroll.bonusApprove") && sheet.status === "pending_review" && review?.canReview && <Button onClick={() => setConfirmApprove(true)}><CheckCircle2 className="mr-1 h-4 w-4" />{t("detail.reviewApprove")}</Button>}
          {can("payroll.bonusApprove") && approved && <Button variant="outline" onClick={() => act(() => bonusApi.reopen(sheet.id), t("detail.reopened"))}><Undo2 className="mr-1 h-4 w-4" />{t("detail.reopen")}</Button>}
        </div>
      </div>

      {sheet.status === "draft" && sheet.returnNote && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{t("detail.returned", { by: sheet.returnedBy, note: sheet.returnNote })}</p>}
      {sheet.status === "pending_review" && <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">{review?.canReview ? t("detail.pendingForReviewer") : t("detail.pendingForMaker")}</p>}
      {approved && sheet.reviewNote && <p className="text-xs text-muted-foreground">{t("detail.reviewNote", { note: sheet.reviewNote })}</p>}

      <Card><CardContent className="grid gap-4 p-4 sm:grid-cols-3 lg:grid-cols-6">
        <div><p className="text-xs text-muted-foreground">{t("detail.pool")}</p>{locked ? <p className="text-lg font-semibold tabular-nums">{money(sheet.poolAmount)}</p> : <Input className="h-9 tabular-nums" type="number" min={0} value={pool} onChange={(e) => setPool(e.target.value)} onBlur={() => Number(pool) !== sheet.poolAmount && act(() => bonusApi.update(sheet.id, { poolAmount: Number(pool || 0) }))} />}</div>
        <div><p className="text-xs text-muted-foreground">{t("detail.payout")}</p>{locked ? <p className="text-lg font-semibold">{sheet.payoutMonth}</p> : <Input className="h-9" type="month" value={sheet.payoutMonth} onChange={(e) => e.target.value && act(() => bonusApi.update(sheet.id, { payoutMonth: e.target.value }))} />}</div>
        <div><p className="text-xs text-muted-foreground">{t("detail.allocated")}</p><p className="text-lg font-semibold tabular-nums">{money(totals.baseTotal)}</p></div>
        <div><p className="text-xs text-muted-foreground">{t("detail.extra")}</p><p className="text-lg font-semibold tabular-nums">{money(totals.extraTotal)}</p></div>
        <div><p className="text-xs text-muted-foreground">{t("detail.total")}</p><p className="text-lg font-bold tabular-nums">{money(totals.total)}</p><p className="text-xs text-muted-foreground">{t("detail.people", { count: totals.paidCount })}</p></div>
        <div><p className="text-xs text-muted-foreground">{t("detail.unallocated")}</p><p className={`text-lg font-semibold tabular-nums ${poolOk ? "text-green-700" : "text-amber-700"}`}>{money(totals.unallocated)}</p><p className="text-xs text-muted-foreground">{poolOk ? t("detail.poolOk") : t("detail.poolLeft", { amount: money(totals.unallocated) })}</p></div>
        {!locked && <label className="flex items-center gap-2 text-sm sm:col-span-3 lg:col-span-6"><Checkbox checked={sheet.redistribute} onCheckedChange={(on) => act(() => bonusApi.update(sheet.id, { redistribute: !!on }))} />{t("detail.redistribute")}</label>}
      </CardContent></Card>

      {rows.length === 0 ? <p className="rounded-md border p-8 text-center text-sm text-muted-foreground">{t("detail.noRows")}</p> : (
        <div className="rounded-md border">
          <Table>
            <TableHeader><TableRow>
              {(["employee", "ratio", "share", "base", "extra"] as const).map((k) => <TableHead key={k}>{t(`detail.columns.${k}`)}</TableHead>)}
              <TableHead className="text-right">{t("detail.columns.final")}</TableHead><TableHead>{t("detail.columns.state")}</TableHead><TableHead className="text-right">{t("detail.columns.actions")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>{rows.map((r) => <Row key={r.employeeId} row={r} locked={locked} onSave={(input) => act(() => bonusApi.updateRow(sheet.id, r.employeeId, input))} onRemove={() => act(() => bonusApi.removeRow(sheet.id, r.employeeId))} />)}</TableBody>
          </Table>
        </div>
      )}
      {approved && <p className="text-xs text-muted-foreground">{t("detail.payrollHint", { month: sheet.payoutMonth })}</p>}
      {!locked && <Button variant="ghost" size="sm" className="text-red-600" onClick={() => setConfirmDelete(true)}><Trash2 className="mr-1 h-4 w-4" />{t("detail.delete")}</Button>}

      <AddPeopleDialog open={adding} employees={employees} departments={departments} existing={new Set(rows.map((r) => r.employeeId))} onClose={() => setAdding(false)} onAdd={(ids) => { setAdding(false); act(() => bonusApi.addPeople(sheet.id, ids)); }} />
      <Dialog open={importing} onOpenChange={setImporting}>
        <DialogContent className="max-h-[92vh] max-w-3xl">
          <DialogHeader><DialogTitle>{t("import.title")}</DialogTitle><DialogDescription>{t("import.hint")}</DialogDescription></DialogHeader>
          <GenericImportPanel fixedKind="bonus" sheetId={sheet.id} onDone={() => { setImporting(false); act(() => bonusApi.get(sheet.id)); }} />
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmApprove} onOpenChange={setConfirmApprove}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{t("detail.approveTitle")}</AlertDialogTitle><AlertDialogDescription>{t("detail.approveBody", { month: sheet.payoutMonth, name: sheet.name })}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel><AlertDialogAction onClick={() => act(() => bonusApi.approve(sheet.id), t("detail.approved"))}>{t("detail.approve")}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmSubmit} onOpenChange={setConfirmSubmit}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{t("detail.submitTitle")}</AlertDialogTitle><AlertDialogDescription>{t("detail.submitBody", { name: sheet.name })}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel><AlertDialogAction onClick={() => act(() => bonusApi.submit(sheet.id), t("detail.submitted"))}>{t("detail.submit")}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={returning !== null} onOpenChange={(o) => !o && setReturning(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{t("detail.returnTitle")}</DialogTitle><DialogDescription>{t("detail.returnBody")}</DialogDescription></DialogHeader>
          <Input value={returning ?? ""} placeholder={t("detail.returnReason")} onChange={(e) => setReturning(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReturning(null)}>{t("common:actions.cancel")}</Button>
            <Button disabled={!(returning ?? "").trim()} onClick={() => { const note = (returning ?? "").trim(); setReturning(null); act(() => bonusApi.returnBack(sheet.id, note), t("detail.returnedDone")); }}>{t("detail.return")}</Button>
          </div>
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{t("detail.deleteTitle")}</AlertDialogTitle><AlertDialogDescription>{t("detail.deleteBody", { name: sheet.name })}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel><AlertDialogAction onClick={() => act(() => bonusApi.remove(sheet.id), t("detail.deleted"), true)}>{t("common:actions.delete")}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default SheetDetail;
