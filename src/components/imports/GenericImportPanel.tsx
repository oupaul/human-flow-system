import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FileDown, RefreshCw, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { apiFetch } from "@/lib/apiClient";
import { genericImportApi } from "@/services/genericImportApi";
import { DoorAlias } from "@/types/doorImport";
import { GenericImportResult, ImportKind, ImportMapping } from "@/types/genericImport";

const NONE = "__none__";
const FIELDS: Record<ImportKind, string[]> = {
  leave: ["employeeNo", "name", "leaveType", "startDate", "endDate", "startTime", "endTime", "days", "hours", "reason", "status"],
  overtime: ["employeeNo", "name", "date", "startTime", "endTime", "hours", "compensation", "dayType", "reason", "status"],
  balance: ["employeeNo", "name", "leaveType", "usedDays", "usedHours", "grantHours", "deadline", "year"],
  training: ["employeeNo", "name", "course", "date", "hours", "result", "score", "certificateNo", "provider", "expiryDate", "notes"],
  bonus: ["employeeNo", "name", "ratio", "extra"],
};
const normHeader = (s: string) => s.replace(/[\s\u3000]+/g, "").replace(/[()（）:：*]/g, "").toLowerCase();
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

// 通用匯入：紙本或其他系統的請假、加班、已用／結餘。欄位自動辨識 → 對應員工 → 預覽 → 確認才寫入，每批都能整批還原
const GenericImportPanel = ({ onDone, fixedKind, sheetId }: { onDone: () => void; fixedKind?: ImportKind; sheetId?: number }) => {
  const { t } = useTranslation(["reports", "common", "training"]);
  const { user } = useAuth();
  const canBalance = user?.role === "admin" || user?.role === "hr";
  const [kind, setKind] = useState<ImportKind>(fixedKind ?? "leave");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<GenericImportResult | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [mode, setMode] = useState<"apply" | "none">("apply");
  const [createCourses, setCreateCourses] = useState(false);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [people, setPeople] = useState<{ employeeId: string; name: string; active: boolean }[]>([]);
  useEffect(() => { apiFetch<{ employeeId: string; name: string; active: boolean }[]>("/employees").then((l) => setPeople(l.filter((e) => e.active))).catch(() => setPeople([])); }, []);

  const aliases = useMemo<DoorAlias[]>(() => (result?.employees.unmatched ?? []).flatMap((u) => (picked[`${u.externalId}|${u.name}`] ? [{ externalId: u.externalId, externalName: u.name, employeeId: picked[`${u.externalId}|${u.name}`] }] : [])), [result, picked]);

  const run = async (dryRun: boolean, over?: { mapping?: ImportMapping; mode?: "apply" | "none"; createCourses?: boolean }) => {
    if (!file) return null;
    return genericImportApi.run(kind, file, { dryRun, mapping: over?.mapping ?? mapping, aliases, balanceMode: over?.mode ?? mode, createCourses: over?.createCourses ?? createCourses, sheetId });
  };
  const preview = async (over?: { mapping?: ImportMapping; mode?: "apply" | "none"; createCourses?: boolean }) => {
    try {
      setBusy(true);
      const r = await run(true, over);
      if (r) { setResult(r); setMapping(r.mapping); setOpen(true); }
    } catch (error) { toast.error(t("reports:genericImport.previewFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    try {
      setBusy(true);
      const r = await run(false);
      if (r) {
        toast.success(t("reports:genericImport.done", { count: r.imported }));
        setOpen(false); setFile(null); setResult(null); setPicked({}); setCreateCourses(false); onDone();
      }
    } catch (error) { toast.error(t("reports:genericImport.importFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const reasonText = (key: string) => t(`reports:doorImport.reason.${key}`);

  const cols = result?.items[0] ? Object.keys(result.items[0]).filter((k) => !["row", "employeeId", "name"].includes(k)) : [];

  return (
    <Card>
      {!fixedKind && <CardHeader>
        <CardTitle>{t("reports:genericImport.title")}</CardTitle>
        <CardDescription>{t("reports:genericImport.description")}</CardDescription>
      </CardHeader>}
      <CardContent className={fixedKind ? "pt-6" : ""}>
        <div className="flex flex-wrap items-end gap-4">
          {!fixedKind && <div className="space-y-2">
            <Label>{t("reports:genericImport.kindLabel")}</Label>
            <Select value={kind} onValueChange={(v) => { setKind(v as ImportKind); setMapping({}); setPicked({}); setCreateCourses(false); }}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="leave">{t("reports:genericImport.kind.leave")}</SelectItem>
                <SelectItem value="overtime">{t("reports:genericImport.kind.overtime")}</SelectItem>
                {canBalance && <SelectItem value="balance">{t("reports:genericImport.kind.balance")}</SelectItem>}
                {canBalance && <SelectItem value="training">{t("reports:genericImport.kind.training")}</SelectItem>}
              </SelectContent>
            </Select>
          </div>}
          <div className="space-y-2">
            <Label htmlFor="genericImportFile">{t("reports:leave.fileLabel")}</Label>
            <Input id="genericImportFile" type="file" accept=".xls,.xlsx,.csv" className="w-64" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>
          <Button disabled={!file || busy} onClick={() => { setMapping({}); setPicked({}); preview({ mapping: {} }); }}><Upload className="mr-2 h-4 w-4" />{t("reports:leave.previewButton")}</Button>
          <Button variant="outline" onClick={async () => { const url = URL.createObjectURL(await genericImportApi.template(kind)); const a = document.createElement("a"); a.href = url; a.download = `${kind}-import-template.xlsx`; a.click(); URL.revokeObjectURL(url); }}>
            <FileDown className="mr-2 h-4 w-4" />{t("reports:doorImport.downloadTemplate")}
          </Button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{t(`reports:genericImport.hint.${kind}`)}</p>
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("reports:genericImport.previewTitle", { kind: t(`reports:genericImport.kind.${kind}`) })}</DialogTitle>
            <DialogDescription>{t("reports:genericImport.previewHint")}</DialogDescription>
          </DialogHeader>
          {result && (
            <div className="space-y-5">
              <section className="space-y-2">
                <h4 className="text-sm font-semibold">{t("reports:doorImport.stepMapping")}</h4>
                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {FIELDS[kind].map((f) => (
                    <div key={f} className="space-y-1">
                      <Label className="text-xs">{t(`reports:genericImport.field.${f}`, { defaultValue: t(`reports:doorImport.field.${f}`, { defaultValue: f }) })}</Label>
                      <Select value={mapping[f] ? result.headers.find((h) => normHeader(h) === normHeader(mapping[f])) ?? NONE : NONE}
                        onValueChange={(v) => { const next = { ...mapping }; if (v === NONE) delete next[f]; else next[f] = v; setMapping(next); preview({ mapping: next }); }}>
                        <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>{t("reports:doorImport.none")}</SelectItem>
                          {result.headers.filter((h) => h.trim()).map((h) => <SelectItem key={h} value={h}>{h.trim()}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  ))}
                </div>
              </section>

              {(kind === "leave" || kind === "overtime") && (
                <section className="space-y-2 rounded-md border p-3 text-sm">
                  <h4 className="font-semibold">{t("reports:genericImport.balanceMode")}</h4>
                  <RadioGroup value={mode} onValueChange={(v) => { setMode(v as "apply" | "none"); preview({ mode: v as "apply" | "none" }); }} className="space-y-1">
                    <label className="flex items-start gap-2"><RadioGroupItem value="apply" className="mt-1" /><span>{t("reports:genericImport.modeApply")}<span className="block text-xs text-muted-foreground">{t("reports:genericImport.modeApplyHint")}</span></span></label>
                    <label className="flex items-start gap-2"><RadioGroupItem value="none" className="mt-1" /><span>{t("reports:genericImport.modeNone")}<span className="block text-xs text-muted-foreground">{t("reports:genericImport.modeNoneHint")}</span></span></label>
                  </RadioGroup>
                </section>
              )}

              <section className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline">{t("reports:genericImport.stat.rows", { count: result.rows.valid })}</Badge>
                <Badge className="bg-green-700 hover:bg-green-700">{t("reports:genericImport.stat.willImport", { count: result.imported })}</Badge>
                <Badge variant="outline">{t("reports:genericImport.stat.employees", { count: result.employees.matched })}</Badge>
                {result.existing > 0 && <Badge variant="outline">{t("reports:genericImport.stat.existing", { count: result.existing })}</Badge>}
                {result.rows.invalidCount > 0 && <Badge variant="outline" className="border-red-300 text-red-700">{t("reports:doorImport.stat.invalid", { count: result.rows.invalidCount })}</Badge>}
                {result.failed.length > 0 && <Badge variant="outline" className="border-red-300 text-red-700">{t("reports:genericImport.stat.failed", { count: result.failed.length })}</Badge>}
                {Object.entries(result.skippedStatus).map(([s, n]) => <Badge key={s} variant="outline">{t("reports:genericImport.stat.skippedStatus", { status: s || "—", count: n })}</Badge>)}
                {result.skippedSystem.length > 0 && <Badge variant="outline">{t("reports:genericImport.stat.skippedSystem", { count: result.skippedSystem.length })}</Badge>}
              </section>

              {kind === "training" && (
                <section className="space-y-2 rounded-md border p-3 text-sm">
                  <label className="flex items-start gap-2">
                    <Checkbox checked={createCourses} className="mt-0.5" onCheckedChange={(on) => { setCreateCourses(!!on); preview({ createCourses: !!on }); }} />
                    <span className="font-semibold">{t("reports:genericImport.createCourses")}<span className="block text-xs font-normal text-muted-foreground">{t("reports:genericImport.createCoursesHint")}</span></span>
                  </label>
                  {(result.coursesToCreate?.length ?? 0) > 0 && <p className="text-xs text-green-800">{t("reports:genericImport.willCreate", { count: result.coursesToCreate!.length, courses: result.coursesToCreate!.join("、") })}</p>}
                </section>
              )}

              {result.unmatchedTypes.length > 0 && (
                <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{kind === "training" ? t("reports:genericImport.unmatchedCourses", { courses: result.unmatchedTypes.join("、") }) : t("reports:genericImport.unmatchedTypes", { types: result.unmatchedTypes.join("、") })}</p>
              )}

              {result.employees.unmatched.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-sm font-semibold text-amber-800">{t("reports:genericImport.stepUnmatched", { count: result.employees.unmatched.length })}</h4>
                  <p className="text-xs text-muted-foreground">{t("reports:genericImport.unmatchedHint")}</p>
                  <Table>
                    <TableHeader><TableRow><TableHead>{t("reports:doorImport.field.employeeNo")}</TableHead><TableHead>{t("reports:doorImport.field.name")}</TableHead><TableHead className="text-right">{t("reports:genericImport.rowsCount")}</TableHead><TableHead>{t("reports:doorImport.whyNot")}</TableHead><TableHead>{t("reports:doorImport.assign")}</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {result.employees.unmatched.map((u) => {
                        const key = `${u.externalId}|${u.name}`;
                        return (
                          <TableRow key={key}>
                            <TableCell className="font-mono text-xs">{u.externalId}</TableCell><TableCell>{u.name}</TableCell>
                            <TableCell className="text-right tabular-nums">{u.count}</TableCell><TableCell className="text-xs">{reasonText(u.reason)}</TableCell>
                            <TableCell>
                              <Select value={picked[key] ?? NONE} onValueChange={(v) => setPicked({ ...picked, [key]: v === NONE ? "" : v })}>
                                <SelectTrigger className="h-8 w-56"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value={NONE}>{t("reports:genericImport.skipThem")}</SelectItem>
                                  {u.suggestions.map((s) => <SelectItem key={`s${s.employeeId}`} value={s.employeeId}>★ {s.name}（{s.employeeId}）</SelectItem>)}
                                  {people.filter((p) => !u.suggestions.some((s) => s.employeeId === p.employeeId)).map((p) => <SelectItem key={p.employeeId} value={p.employeeId}>{p.name}（{p.employeeId}）</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  {aliases.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => preview()}><RefreshCw className="mr-1 h-4 w-4" />{t("reports:doorImport.applyAssign")}</Button>}
                </section>
              )}

              {result.failed.length > 0 && (
                <section className="space-y-1">
                  <h4 className="text-sm font-semibold text-red-700">{t("reports:genericImport.failedTitle")}</h4>
                  <ul className="max-h-32 space-y-0.5 overflow-auto text-xs">{result.failed.slice(0, 30).map((f) => <li key={`${f.row}${f.reason}`}>{t("reports:genericImport.rowLabel", { row: f.row })} {f.name}：{f.reason}</li>)}</ul>
                </section>
              )}

              {result.items.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-sm font-semibold">{t("reports:genericImport.sampleTitle", { count: result.items.length })}</h4>
                  <div className="max-h-56 overflow-auto rounded-md border">
                    <Table>
                      <TableHeader><TableRow><TableHead>{t("reports:doorImport.employee")}</TableHead>{cols.map((c) => <TableHead key={c}>{t(`reports:genericImport.col.${c}`, { defaultValue: c })}</TableHead>)}</TableRow></TableHeader>
                      <TableBody>
                        {result.items.map((it, i) => (
                          <TableRow key={`${it.row}-${i}`}>
                            <TableCell>{it.name}</TableCell>
                            {cols.map((c) => <TableCell key={c} className="text-xs tabular-nums">{c === "result" ? t(`training:result.${String(it[c])}`, { defaultValue: String(it[c] ?? "—") }) : String(it[c] ?? "—")}</TableCell>)}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </section>
              )}
              {result.rows.invalid.length > 0 && <p className="text-xs text-red-700">{t("reports:genericImport.invalidRows", { rows: result.rows.invalid.slice(0, 5).map((r) => `${r.row}(${r.reason})`).join("、") })}</p>}
              <p className="text-xs text-muted-foreground">{t("reports:genericImport.footer")}</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy || !result || result.imported === 0} onClick={confirm}>{t("reports:genericImport.confirm", { count: result?.imported ?? 0 })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default GenericImportPanel;
