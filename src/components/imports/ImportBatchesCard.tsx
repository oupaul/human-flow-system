import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Undo2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { genericImportApi } from "@/services/genericImportApi";
import { ImportBatch, RevertResult } from "@/types/genericImport";

const PAGE = 20;
const ALL = "all";
const KINDS = ["leave", "attendance", "overtime", "door", "balance", "training"];
const fmtTime = (v: string) => String(v).replace("T", " ").slice(0, 16);

// 匯入紀錄：每次匯入一列，可看詳情；新的匯入（門禁考勤、通用請假／加班／已用結餘）可整批還原，外勤筋斗雲的匯入只顯示
const ImportBatchesCard = ({ refreshKey }: { refreshKey: number }) => {
  const { t } = useTranslation(["reports", "common"]);
  const { user } = useAuth();
  const canRevert = user?.role === "admin" || user?.role === "hr";
  const [rows, setRows] = useState<ImportBatch[]>([]);
  const [total, setTotal] = useState(0);
  const [kind, setKind] = useState(ALL);
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState<ImportBatch | null>(null);
  const [confirm, setConfirm] = useState<ImportBatch | null>(null);
  const [result, setResult] = useState<(RevertResult & { id: number }) | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await genericImportApi.batches({ kind: kind === ALL ? undefined : kind, limit: PAGE, offset: page * PAGE });
      setRows(r.rows); setTotal(r.total);
    } catch { setRows([]); setTotal(0); }
  }, [kind, page]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const openDetail = async (b: ImportBatch) => {
    try { setDetail(await genericImportApi.batch(b.id)); } catch (error) { toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); }
  };
  const revert = async () => {
    if (!confirm) return;
    try {
      setBusy(true);
      const r = await genericImportApi.revert(confirm.id);
      setResult({ ...r, id: confirm.id });
      setConfirm(null);
      await load();
    } catch (error) {
      toast.error(t("reports:batches.revertFailed"), { description: error instanceof Error ? error.message : undefined, duration: 10000 });
      setConfirm(null);
    } finally { setBusy(false); }
  };
  const kindLabel = (k: string) => t(`reports:leave.logs.kind.${k}`, { defaultValue: k });
  const status = (b: ImportBatch) => b.revertedAt
    ? <Badge variant="outline" className="border-slate-300 text-slate-600">{t("reports:batches.reverted")}</Badge>
    : b.revertable ? <Badge variant="outline" className="border-green-300 text-green-800">{t("reports:batches.revertable")}</Badge> : <span className="text-xs text-muted-foreground">—</span>;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("reports:leave.logs.title")}</CardTitle>
        <CardDescription>{t("reports:batches.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <Select value={kind} onValueChange={(v) => { setKind(v); setPage(0); }}>
            <SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("reports:batches.allKinds")}</SelectItem>
              {KINDS.map((k) => <SelectItem key={k} value={k}>{kindLabel(k)}</SelectItem>)}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">{t("reports:batches.total", { count: total })}</span>
        </div>
        <div className="rounded-md border">
          <Table>
            <TableHeader><TableRow>
              <TableHead>{t("reports:imports.logTime")}</TableHead><TableHead>{t("reports:batches.kind")}</TableHead><TableHead>{t("reports:imports.logActor")}</TableHead>
              <TableHead>{t("reports:imports.logFile")}</TableHead><TableHead className="text-right">{t("reports:batches.counts")}</TableHead><TableHead>{t("reports:batches.status")}</TableHead><TableHead className="text-right">{t("common:table.actions")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={7} className="h-16 text-center text-muted-foreground">{t("reports:batches.empty")}</TableCell></TableRow>}
              {rows.map((b) => (
                <TableRow key={b.id} className={b.revertedAt ? "text-muted-foreground" : ""}>
                  <TableCell className="whitespace-nowrap text-xs tabular-nums">{fmtTime(b.created_at)}</TableCell>
                  <TableCell>{kindLabel(b.kind)}</TableCell>
                  <TableCell className="text-xs">{b.actor}</TableCell>
                  <TableCell className="max-w-[16rem] truncate text-xs" title={b.fileName ?? ""}>{b.fileName}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{b.imported} / {b.total}</TableCell>
                  <TableCell>{status(b)}</TableCell>
                  <TableCell className="space-x-1 whitespace-nowrap text-right">
                    <Button size="sm" variant="ghost" onClick={() => openDetail(b)}>{t("reports:batches.detail")}</Button>
                    {canRevert && b.revertable && !b.revertedAt && <Button size="sm" variant="outline" onClick={() => setConfirm(b)}><Undo2 className="mr-1 h-4 w-4" />{t("reports:batches.revert")}</Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-end gap-2 text-sm">
            <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>{t("reports:batches.prev")}</Button>
            <span className="tabular-nums">{page + 1} / {pages}</span>
            <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{t("reports:batches.next")}</Button>
          </div>
        )}
      </CardContent>

      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("reports:batches.detailTitle", { id: detail?.id })}</DialogTitle>
            <DialogDescription>{detail ? `${kindLabel(detail.kind)} · ${detail.fileName ?? ""}` : ""}</DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="space-y-3 text-sm">
              <dl className="grid grid-cols-3 gap-x-3 gap-y-1">
                <dt className="text-muted-foreground">{t("reports:imports.logTime")}</dt><dd className="col-span-2">{fmtTime(detail.created_at)}</dd>
                <dt className="text-muted-foreground">{t("reports:imports.logActor")}</dt><dd className="col-span-2">{detail.actor}</dd>
                <dt className="text-muted-foreground">{t("reports:batches.counts")}</dt><dd className="col-span-2">{t("reports:batches.countsText", { imported: detail.imported, total: detail.total, skipped: detail.skipped })}</dd>
                <dt className="text-muted-foreground">{t("reports:batches.status")}</dt><dd className="col-span-2">{detail.revertedAt ? t("reports:batches.revertedAt", { at: fmtTime(detail.revertedAt), by: detail.revertedBy }) : detail.revertable ? t("reports:batches.revertable") : t("reports:batches.notRevertable")}</dd>
              </dl>
              {detail.items && Object.keys(detail.items).length > 0 && (
                <div>
                  <p className="mb-1 font-medium">{t("reports:batches.changes")}</p>
                  <ul className="list-disc pl-5 text-xs">{Object.entries(detail.items).map(([k, n]) => <li key={k}>{t(`reports:batches.item.${k}`, { defaultValue: k })}：{n}</li>)}</ul>
                </div>
              )}
              {detail.summary && <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 text-xs">{JSON.stringify(detail.summary, null, 1)}</pre>}
              {!detail.revertable && !detail.revertedAt && <p className="text-xs text-muted-foreground">{t("reports:batches.notRevertableHint")}</p>}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("reports:batches.confirmTitle", { id: confirm?.id })}</AlertDialogTitle>
            <AlertDialogDescription>{t("reports:batches.confirmBody", { kind: confirm ? kindLabel(confirm.kind) : "", file: confirm?.fileName ?? "", count: confirm?.imported ?? 0 })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={revert}>{t("reports:batches.confirmRevert")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!result} onOpenChange={(o) => !o && setResult(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{result?.done ? t("reports:batches.resultDone") : t("reports:batches.resultPartial")}</DialogTitle>
            <DialogDescription>{t("reports:batches.resultText", { reverted: result?.reverted ?? 0, conflicts: result?.conflictCount ?? 0 })}</DialogDescription>
          </DialogHeader>
          {result && result.conflicts.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm text-amber-800">{t("reports:batches.conflictHint")}</p>
              <ul className="max-h-48 space-y-1 overflow-auto text-xs">{result.conflicts.map((c) => <li key={`${c.itemType}${c.key}`}><span className="font-medium">{c.employeeId ?? ""}</span> {c.reason}</li>)}</ul>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default ImportBatchesCard;
