import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiFetch } from "@/lib/apiClient";
import { useLeaveAmount } from "@/lib/leaveAmount";

interface Row { type: "annual" | "sick"; employeeId: string; name: string; current: number; computed: number; from: string; to: string }
interface Props { open: boolean; onOpenChange: (open: boolean) => void; onApplied: () => void }

const keyOf = (r: Row) => `${r.employeeId}|${r.type}`;

// 核對假別餘額：已核准請假紀錄的合計 vs 目前已用天數。紀錄合計比目前多（沒扣到）的預設勾選；
// 比目前少的（可能是上線前已休的人工基準）預設不勾，由人資判斷
const LeaveReconcileDialog = ({ open, onOpenChange, onApplied }: Props) => {
  const { t } = useTranslation(["leaveManagement", "common"]);
  const fmt = useLeaveAmount();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ rows: Row[] }>("/leave-balances/reconcile");
      setRows(data.rows);
      setPicked(new Set(data.rows.filter((r) => r.computed > r.current).map(keyOf)));
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined });
      onOpenChange(false);
    }
  }, [t, onOpenChange]);

  useEffect(() => { if (open) { setRows(null); load(); } }, [open, load]);

  const apply = async () => {
    if (!rows) return;
    try {
      setBusy(true);
      const items = rows.filter((r) => picked.has(keyOf(r))).map((r) => ({ employeeId: r.employeeId, type: r.type }));
      const result = await apiFetch<{ count: number }>("/leave-balances/reconcile/apply", { method: "POST", body: JSON.stringify({ items }) });
      toast.success(t("leaveManagement:reconcile.done", { count: result.count }));
      onApplied();
      await load();
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("leaveManagement:reconcile.title")}</DialogTitle>
          <DialogDescription>{t("leaveManagement:reconcile.description")}</DialogDescription>
        </DialogHeader>
        {!rows ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("leaveManagement:reconcile.allMatch")}</p>
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader><TableRow>
                <TableHead className="w-10" /><TableHead>{t("common:table.name")}</TableHead><TableHead>{t("leaveManagement:reconcile.type")}</TableHead>
                <TableHead className="text-right">{t("leaveManagement:reconcile.current")}</TableHead><TableHead className="text-right">{t("leaveManagement:reconcile.computed")}</TableHead>
                <TableHead>{t("leaveManagement:reconcile.range")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={keyOf(r)}>
                    <TableCell><Checkbox checked={picked.has(keyOf(r))} onCheckedChange={(v) => setPicked((s) => { const n = new Set(s); if (v === true) n.add(keyOf(r)); else n.delete(keyOf(r)); return n; })} /></TableCell>
                    <TableCell>{r.name}<span className="ml-1 text-xs text-muted-foreground">{r.employeeId}</span></TableCell>
                    <TableCell>{t(`leaveManagement:reconcile.types.${r.type}`)}</TableCell>
                    <TableCell className="text-right">{fmt(r.current)}</TableCell>
                    <TableCell className={`text-right font-medium ${r.computed > r.current ? "text-amber-700" : ""}`}>{fmt(r.computed)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{r.from} ~ {r.to}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{t("leaveManagement:reconcile.note")}</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common:actions.close", { defaultValue: "關閉" })}</Button>
          <Button disabled={busy || picked.size === 0} onClick={apply}>{t("leaveManagement:reconcile.apply", { count: picked.size })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LeaveReconcileDialog;
