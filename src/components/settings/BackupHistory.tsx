import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Download, Minus, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiFetch, apiFetchBlob } from "@/lib/apiClient";

type DayStatus = "ok" | "failed" | "none";
interface RunCell { status: DayStatus; source?: "run" | "file"; at: string | null; sizeBytes: number | null; message: string | null; attempts: number }
interface History {
  state: "ok" | "warn" | "down";
  problems: string[];
  lastSuccessAt: string | null;
  hoursSinceSuccess: number | null;
  streakDays: number;
  staleHours: number;
  days: { date: string; local: RunCell; upload: RunCell; dbBytes: number | null; uploadsBytes: number | null }[];
  files: { name: string; kind: "db" | "uploads"; sizeBytes: number; modifiedAt: string }[] | null;
}

const sizeText = (bytes: number | null) => (bytes === null ? "" : bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.ceil(bytes / 1024))} KB`);

// 備份紀錄：整體健康狀態、近 30 天每天有沒有備份、主機上實際存在的備份檔（再驗證身分後可下載）
const BackupHistory = ({ refreshKey, smbEnabled }: { refreshKey: string; smbEnabled: boolean }) => {
  const { t } = useTranslation(["settings", "common"]);
  const [data, setData] = useState<History | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setData(await apiFetch<History>("/settings/backup/history")); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); }
  }, [t]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const download = async () => {
    if (!target) return;
    try {
      setBusy(true);
      const blob = await apiFetchBlob(`/settings/backup/files/${encodeURIComponent(target)}/download`, { method: "POST", body: JSON.stringify({ password }) });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = target;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(t("settings:backup.history.downloaded", { name: target }));
      setTarget(null);
      setPassword("");
    } catch (error) {
      toast.error(t("settings:backup.history.downloadFailed"), { description: error instanceof Error ? error.message : undefined });
    } finally { setBusy(false); }
  };

  if (!data) return null;
  const icon = (c: RunCell) => c.status === "ok" ? <CheckCircle2 className="h-4 w-4 text-green-600" /> : c.status === "failed" ? <XCircle className="h-4 w-4 text-red-600" /> : <Minus className="h-4 w-4 text-muted-foreground" />;
  const tone = data.state === "ok" ? "border-green-300 bg-green-50 text-green-900" : data.state === "warn" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-red-300 bg-red-50 text-red-900";
  // 今天還沒到備份時間不算沒備份
  const missing = data.days.filter((d, i) => d.local.status !== "ok" && !(i === 0 && d.local.status === "none")).length;
  // 當天備份的大小：磁碟上有資料庫與附件兩個檔時顯示「合計（資料庫＋附件）」
  const localSize = (d: History["days"][number]) => d.dbBytes !== null && d.uploadsBytes !== null
    ? t("settings:backup.history.sizeBreakdown", { total: sizeText(d.dbBytes + d.uploadsBytes), db: sizeText(d.dbBytes), uploads: sizeText(d.uploadsBytes) })
    : sizeText(d.local.sizeBytes);

  return (
    <div className="space-y-4">
      <div className={`flex items-start gap-2 rounded-md border p-3 text-sm ${tone}`}>
        {data.state === "ok" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
        <div>
          <p className="font-medium">{t(`settings:backup.history.state.${data.state}`)}</p>
          <p>{data.lastSuccessAt ? t("settings:backup.history.lastSuccess", { at: data.lastSuccessAt, streak: data.streakDays }) : t("settings:backup.history.neverSuccess")}</p>
          {data.problems.map((p) => <p key={p}>・{t(`settings:backup.history.problem.${p}`, { hours: data.staleHours })}</p>)}
        </div>
      </div>

      <div>
        <h4 className="mb-2 text-sm font-medium">{t("settings:backup.history.daysTitle", { missing })}</h4>
        <div className="max-h-72 overflow-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">{t("settings:backup.history.date")}</th>
                <th className="px-3 py-2">{t("settings:backup.lastBackup")}</th>
                {smbEnabled && <th className="px-3 py-2">{t("settings:backup.lastUpload")}</th>}
              </tr>
            </thead>
            <tbody>
              {data.days.map((d) => (
                <tr key={d.date} className={`border-t ${d.local.status === "failed" ? "bg-red-50" : ""}`}>
                  <td className="px-3 py-1.5 tabular-nums">{d.date}</td>
                  <td className="px-3 py-1.5">
                    <span className="flex items-center gap-2" title={d.local.message ?? ""}>
                      {icon(d.local)}{d.local.status === "ok" ? `${d.local.at?.slice(11, 16)} · ${localSize(d)}${d.local.source === "file" ? ` · ${t("settings:backup.history.fromFile")}` : ""}` : t(`settings:backup.history.day.${d.local.status}`)}
                    </span>
                  </td>
                  {smbEnabled && (
                    <td className="px-3 py-1.5">
                      <span className="flex items-center gap-2" title={d.upload.message ?? ""}>
                        {icon(d.upload)}{d.upload.status === "ok" ? d.upload.at?.slice(11, 16) : t(`settings:backup.history.day.${d.upload.status}`)}
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <h4 className="mb-2 text-sm font-medium">{t("settings:backup.history.filesTitle")}</h4>
        {data.files === null ? <p className="text-sm text-amber-700">{t("settings:backup.history.filesUnavailable")}</p> : data.files.length === 0 ? <p className="text-sm text-muted-foreground">{t("settings:backup.history.noFiles")}</p> : (
          <div className="max-h-72 overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <tbody>
                {data.files.map((f) => (
                  <tr key={f.name} className="border-t first:border-t-0">
                    <td className="break-all px-3 py-1.5 font-mono text-xs">{f.name}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{sizeText(f.sizeBytes)}</td>
                    <td className="px-3 py-1.5 text-right">
                      <Button size="sm" variant="outline" onClick={() => { setTarget(f.name); setPassword(""); }}><Download className="mr-1 h-4 w-4" />{t("settings:backup.history.download")}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.files && data.files.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{t("settings:backup.history.filesHint")}</p>}
      </div>

      <Dialog open={!!target} onOpenChange={(open) => { if (!open) { setTarget(null); setPassword(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("settings:backup.history.downloadTitle")}</DialogTitle>
            <DialogDescription>{t("settings:backup.history.downloadWarn", { name: target })}</DialogDescription>
          </DialogHeader>
          <Input type="password" autoComplete="current-password" placeholder={t("settings:backup.history.passwordPlaceholder")} value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !busy) download(); }} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy} onClick={download}>{t("settings:backup.history.download")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default BackupHistory;
