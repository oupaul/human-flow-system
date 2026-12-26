import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { apiFetch } from "@/lib/apiClient";

interface Preview {
  created: number; dryRun: boolean;
  employees: { employeeId: string; name: string; department: string | null; dates: string[] }[];
  skipped: { locked: number; confirmed: number };
  cutoff: { import: string | null; door: string | null; system: string };
}

// 補齊整天沒打卡的上班日（人資）：匯入來源的員工整天沒來，匯入檔裡沒有那一天，考勤紀錄就沒有那筆；先預覽再補
const FillNoPunchDialog = ({ open, onOpenChange, defaultFrom, defaultTo, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; defaultFrom: string; defaultTo: string; onDone: () => void }) => {
  const { t } = useTranslation(["reports", "common"]);
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  useEffect(() => { if (open) apiFetch<{ autoFill: boolean }>("/attendance/fill-no-punch-settings").then((s) => setAuto(s.autoFill)).catch(() => undefined); }, [open]);
  const saveAuto = async (value: boolean) => {
    setAuto(value);
    try { await apiFetch("/attendance/fill-no-punch-settings", { method: "PUT", body: JSON.stringify({ autoFill: value }) }); toast.success(t("common:common.saveSuccess")); }
    catch (error) { setAuto(!value); toast.error(t("common:common.saveFailed"), { description: error instanceof Error ? error.message : undefined }); }
  };
  useEffect(() => { if (open) { setFrom(defaultFrom); setTo(defaultTo); setPreview(null); } }, [open, defaultFrom, defaultTo]);

  const run = async (dryRun: boolean) => {
    try {
      setBusy(true);
      const out = await apiFetch<Preview>("/attendance/fill-no-punch", { method: "POST", body: JSON.stringify({ from, to, dryRun }) });
      if (dryRun) setPreview(out);
      else { toast.success(t("reports:fillNoPunch.done", { count: out.created })); setPreview(null); onDone(); onOpenChange(false); }
    } catch (error) { toast.error(t("common:common.saveFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("reports:fillNoPunch.title")}</DialogTitle>
          <DialogDescription>{t("reports:fillNoPunch.hint")}</DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2 rounded-md border bg-muted/30 p-2 text-sm"><Switch checked={auto} onCheckedChange={saveAuto} />{t("reports:fillNoPunch.auto")}</label>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1"><Label>{t("reports:attendanceRecords.dateFrom")}</Label><Input type="date" className="w-40" value={from} onChange={(e) => { setFrom(e.target.value); setPreview(null); }} /></div>
          <div className="space-y-1"><Label>{t("reports:attendanceRecords.dateTo")}</Label><Input type="date" className="w-40" value={to} onChange={(e) => { setTo(e.target.value); setPreview(null); }} /></div>
          <Button variant="outline" disabled={busy || !from || !to} onClick={() => run(true)}>{t("reports:fillNoPunch.preview")}</Button>
        </div>
        {preview && (
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("reports:fillNoPunch.result", { count: preview.created, people: preview.employees.length })}</p>
            <p className="text-xs text-muted-foreground">{t("reports:fillNoPunch.cutoff", { import: preview.cutoff.import ?? "—", door: preview.cutoff.door ?? "—" })}</p>
            {(preview.skipped.locked > 0 || preview.skipped.confirmed > 0) && <p className="text-xs text-amber-700">{t("reports:fillNoPunch.skipped", { locked: preview.skipped.locked, confirmed: preview.skipped.confirmed })}</p>}
            {preview.employees.length > 0 && (
              <ul className="max-h-64 space-y-1 overflow-y-auto rounded-md border p-2 text-sm">
                {preview.employees.map((e) => <li key={e.employeeId}><span className="font-medium">{e.name}</span><span className="ml-1 text-xs text-muted-foreground">{e.employeeId}</span>：{e.dates.map((d) => d.slice(5)).join("、")}</li>)}
              </ul>
            )}
            <Button disabled={busy || preview.created === 0} onClick={() => run(false)}>{t("reports:fillNoPunch.confirm", { count: preview.created })}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default FillNoPunchDialog;
