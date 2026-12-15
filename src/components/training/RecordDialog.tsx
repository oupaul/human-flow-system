import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trainingApi } from "@/services/trainingApi";
import { RESULTS, TrainingRecord } from "@/types/training";

// 修改單筆上課紀錄：時數、結果、成績、證書編號、到期日與證書檔案
const RecordDialog = ({ record, onClose, onSaved }: { record: TrainingRecord | null; onClose: () => void; onSaved: () => void }) => {
  const { t } = useTranslation(["training", "common"]);
  const [f, setF] = useState({ completedDate: "", hours: "", result: "pass", score: "", certificateNo: "", provider: "", expiryDate: "", notes: "" });
  const [file, setFile] = useState<File | null>(null);
  const [current, setCurrent] = useState<TrainingRecord | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!record) return;
    setCurrent(record); setFile(null);
    setF({ completedDate: record.completedDate, hours: String(record.hours), result: record.result, score: record.score ?? "", certificateNo: record.certificateNo ?? "", provider: record.provider ?? "", expiryDate: record.expiryDate ?? "", notes: record.notes ?? "" });
  }, [record]);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    if (!record) return;
    try {
      setBusy(true);
      await trainingApi.updateRecord(record.id, { ...f, hours: Number(f.hours || 0) });
      if (file) await trainingApi.upload(record.id, file);
      toast.success(t("training:recordForm.saved")); onSaved(); onClose();
    } catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setBusy(false); }
  };
  const removeFile = async () => {
    if (!current) return;
    try { await trainingApi.removeAttachment(current.id); setCurrent({ ...current, hasAttachment: false, attachmentName: null }); onSaved(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); }
  };

  return (
    <Dialog open={!!record} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader><DialogTitle>{t("training:recordForm.title")}</DialogTitle><DialogDescription>{record ? `${record.employeeName}（${record.employeeId}）· ${record.courseName}` : ""}</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1"><Label>{t("training:recordForm.date")}</Label><Input type="date" value={f.completedDate} onChange={(e) => set("completedDate", e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("training:recordForm.hours")}</Label><Input type="number" min={0} step={0.5} value={f.hours} onChange={(e) => set("hours", e.target.value)} /></div>
            <div className="space-y-1">
              <Label>{t("training:recordForm.result")}</Label>
              <Select value={f.result} onValueChange={(v) => set("result", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{RESULTS.map((r) => <SelectItem key={r} value={r}>{t(`training:result.${r}`)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1"><Label>{t("training:recordForm.score")}</Label><Input value={f.score} maxLength={20} onChange={(e) => set("score", e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("training:recordForm.cert")}</Label><Input value={f.certificateNo} maxLength={60} onChange={(e) => set("certificateNo", e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("training:recordForm.expiry")}</Label><Input type="date" value={f.expiryDate} onChange={(e) => set("expiryDate", e.target.value)} /></div>
          </div>
          <div className="space-y-1"><Label>{t("training:recordForm.provider")}</Label><Input value={f.provider} maxLength={100} onChange={(e) => set("provider", e.target.value)} /></div>
          <div className="space-y-1"><Label>{t("training:recordForm.notes")}</Label><Input value={f.notes} maxLength={500} onChange={(e) => set("notes", e.target.value)} /></div>
          <div className="space-y-1">
            <Label>{t("training:recordForm.attachment")}</Label>
            {current?.hasAttachment && <p className="flex items-center gap-2 text-xs">{t("training:recordForm.attachmentCurrent", { name: current.attachmentName })}<Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-red-600" onClick={removeFile}>{t("training:recordForm.attachmentRemove")}</Button></p>}
            <Input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <p className="text-xs text-muted-foreground">{t("training:recordForm.attachmentHint")}</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy || !f.completedDate} onClick={save}>{t("training:recordForm.save")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default RecordDialog;
