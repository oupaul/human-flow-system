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
  files: BackupFile[] | null;
}
interface BackupFile { name: string; kind: "db" | "uploads"; sizeBytes: number; modifiedAt: string }

const RECENT_SETS = 7;   // 備份檔預設只列最近幾份，其餘按「顯示全部」展開
const FILE_RE = /^(db|uploads)-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\d{2}\./;
// 同一次備份的資料庫檔與附件檔併成一列（檔名裡的日期時間相同）
const groupFiles = (files: BackupFile[]) => {
  const sets = new Map<string, { key: string; label: string; db?: BackupFile; uploads?: BackupFile }>();
  for (const f of files) {
    const m = FILE_RE.exec(f.name);
    const key = m ? `${m[2]}${m[3]}${m[4]}${m[5]}${m[6]}` : f.name;
    const set = sets.get(key) ?? { key, label: m ? `${m[2]}-${m[3]}-${m[4]} ${m[5]}:${m[6]}` : f.name };
    if (f.kind === "db") set.db = f; else set.uploads = f;
    sets.set(key, set);
  }
  return [...sets.values()].sort((a, b) => b.key.localeCompare(a.key));
};

const sizeText = (bytes: number | null) => (bytes === null ? "" : bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.ceil(bytes / 1024))} KB`);

// 備份紀錄：整體健康狀態、近 30 天每天有沒有備份、主機上實際存在的備份檔（再驗證身分後可下載）
const BackupHistory = ({ refreshKey, smbEnabled }: { refreshKey: string; smbEnabled: boolean }) => {
  const { t } = useTranslation(["settings", "common"]);
  const [data, setData] = useState<History | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [showAllFiles, setShowAllFiles] = useState(false);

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
  const fileSets = groupFiles(data.files ?? []);
  const shownSets = showAllFiles ? fileSets : fileSets.slice(0, RECENT_SETS);
  const chrono = [...data.days].reverse();   // 色塊由舊到新（左到右）
  // 預設選「最近一天」：今天還沒到備份時間就選昨天
  const selected = data.days.find((d) => d.date === selectedDate) ?? (data.days[0].local.status === "none" && data.days[1] ? data.days[1] : data.days[0]);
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

      <div className="space-y-2">
        <h4 className="text-sm font-medium">{t("settings:backup.history.daysTitle", { missing })}</h4>
        <div className="space-y-1">
          {([["local", t("settings:backup.history.strip.local"), "h-6"], ...(smbEnabled ? [["upload", t("settings:backup.history.strip.upload"), "h-3"]] : [])] as [("local" | "upload"), string, string][]).map(([kind, label, height]) => (
            <div key={kind} className="flex items-center gap-2">
              <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
              <div className="grid flex-1 gap-1" style={{ gridTemplateColumns: `repeat(${chrono.length}, minmax(0, 1fr))` }}>
                {chrono.map((d) => {
                  const c = d[kind];
                  const pending = c.status === "none" && d.date === data.days[0].date;
                  return (
                    <button key={d.date} type="button" aria-label={`${d.date} ${t(`settings:backup.history.day.${c.status}`)}`} title={`${d.date} ${c.status === "ok" ? t("settings:backup.history.day.ok") : t(`settings:backup.history.day.${c.status}`)}`}
                      onClick={() => setSelectedDate(d.date)}
                      className={`${height} rounded-sm transition ${c.status === "ok" ? "bg-green-500 hover:bg-green-600" : c.status === "failed" ? "bg-red-500 hover:bg-red-600" : pending ? "border border-dashed border-slate-300 hover:bg-slate-100" : "bg-slate-300 hover:bg-slate-400"} ${d.date === selected.date ? "ring-2 ring-slate-900 ring-offset-1" : ""}`} />
                  );
                })}
              </div>
            </div>
          ))}
          <div className="flex items-center gap-2">
            <span className="w-20 shrink-0" />
            <div className="flex flex-1 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{chrono[0]?.date.slice(5)}</span>
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-green-500" />{t("settings:backup.history.day.ok")}</span>
                <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-red-500" />{t("settings:backup.history.day.failed")}</span>
                <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-slate-300" />{t("settings:backup.history.day.none")}</span>
              </span>
              <span>{chrono[chrono.length - 1]?.date.slice(5)}</span>
            </div>
          </div>
        </div>
        <div className={`rounded-md border p-3 text-sm ${selected.local.status === "failed" ? "border-red-300 bg-red-50" : "bg-muted/30"}`}>
          <p className="mb-1 text-xs text-muted-foreground">{t("settings:backup.history.strip.hint")} <span className="font-medium text-foreground tabular-nums">{selected.date}</span></p>
          <p className="flex flex-wrap items-center gap-2">
            <span className="w-20 shrink-0 text-xs text-muted-foreground">{t("settings:backup.history.strip.local")}</span>
            {icon(selected.local)}
            {selected.local.status === "ok" ? `${selected.local.at?.slice(11, 16)} · ${localSize(selected)}${selected.local.source === "file" ? ` · ${t("settings:backup.history.fromFile")}` : ""}` : t(`settings:backup.history.day.${selected.local.status}`)}
            {selected.local.status === "failed" && selected.local.message && <span className="text-xs text-red-700">（{selected.local.message}）</span>}
          </p>
          {smbEnabled && (
            <p className="mt-1 flex flex-wrap items-center gap-2">
              <span className="w-20 shrink-0 text-xs text-muted-foreground">{t("settings:backup.history.strip.upload")}</span>
              {icon(selected.upload)}
              {selected.upload.status === "ok" ? selected.upload.at?.slice(11, 16) : t(`settings:backup.history.day.${selected.upload.status}`)}
              {selected.upload.status === "failed" && selected.upload.message && <span className="text-xs text-red-700">（{selected.upload.message}）</span>}
            </p>
          )}
        </div>
      </div>

      <div>
        <h4 className="mb-2 text-sm font-medium">{t("settings:backup.history.filesTitleCount", { count: fileSets.length })}</h4>
        {data.files === null ? <p className="text-sm text-amber-700">{t("settings:backup.history.filesUnavailable")}</p> : data.files.length === 0 ? <p className="text-sm text-muted-foreground">{t("settings:backup.history.noFiles")}</p> : (
          <>
            <div className="overflow-hidden rounded-md border">
              <div className="grid grid-cols-[1fr_1fr_1fr] gap-2 bg-muted px-3 py-2 text-xs text-muted-foreground">
                <span>{t("settings:backup.history.fileTime")}</span><span>{t("settings:backup.history.fileDb")}</span><span>{t("settings:backup.history.fileUploads")}</span>
              </div>
              {shownSets.map((set) => (
                <div key={set.key} className="grid grid-cols-[1fr_1fr_1fr] items-center gap-2 border-t px-3 py-1.5 text-sm">
                  <span className="tabular-nums" title={[set.db?.name, set.uploads?.name].filter(Boolean).join("\n")}>{set.label}</span>
                  {([set.db, set.uploads] as (BackupFile | undefined)[]).map((f, i) => (
                    <span key={i} className="flex flex-wrap items-center gap-2">
                      {f ? (<>
                        <span className="tabular-nums text-muted-foreground">{sizeText(f.sizeBytes)}</span>
                        <Button size="sm" variant="outline" className="h-7 px-2" title={f.name} onClick={() => { setTarget(f.name); setPassword(""); }}><Download className="mr-1 h-3.5 w-3.5" />{t("settings:backup.history.download")}</Button>
                      </>) : <span className="text-muted-foreground">—</span>}
                    </span>
                  ))}
                </div>
              ))}
            </div>
            {fileSets.length > RECENT_SETS && (
              <Button variant="ghost" size="sm" className="mt-1" onClick={() => setShowAllFiles(!showAllFiles)}>
                {showAllFiles ? t("settings:backup.history.showRecent", { count: RECENT_SETS }) : t("settings:backup.history.showAll", { count: fileSets.length })}
              </Button>
            )}
          </>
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
