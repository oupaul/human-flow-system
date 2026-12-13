import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FileDown, RefreshCw, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiFetch } from "@/lib/apiClient";
import { doorImportApi } from "@/services/doorImportApi";
import { DoorAlias, DoorAliasRow, DoorField, DoorImportResult, DoorMapping, DoorRules } from "@/types/doorImport";

const NONE = "__none__";
const FIELDS: DoorField[] = ["employeeNo", "name", "card", "date", "time", "datetime", "door", "status"];
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "—");
// 與後端 normalizeHeader 相同：去掉空白與括號、冒號、星號，轉小寫
const normHeader = (s: string) => s.replace(/[\s\u3000]+/g, "").replace(/[()（）:：*]/g, "").toLowerCase();

// 門禁（刷卡設備）考勤匯入：上傳「每刷一次一列」的原始紀錄 → 確認欄位對應與清理規則 → 指定對不上的員工 → 預覽 → 匯入
const DoorImportPanel = ({ onDone }: { onDone: () => void }) => {
  const { t } = useTranslation(["reports", "common"]);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<DoorImportResult | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mapping, setMapping] = useState<DoorMapping>({});
  const [rules, setRules] = useState<Partial<DoorRules>>({});
  const [statusInclude, setStatusInclude] = useState<string[] | null>(null);
  const [doorsInclude, setDoorsInclude] = useState<string[] | null>(null);
  const [switchSource, setSwitchSource] = useState(true);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [people, setPeople] = useState<{ employeeId: string; name: string; active: boolean }[]>([]);
  const [saved, setSaved] = useState<DoorAliasRow[]>([]);

  const loadAliases = useCallback(() => { doorImportApi.aliases().then(setSaved).catch(() => setSaved([])); }, []);
  useEffect(() => { loadAliases(); apiFetch<{ employeeId: string; name: string; active: boolean }[]>("/employees").then((list) => setPeople(list.filter((e) => e.active))).catch(() => setPeople([])); }, [loadAliases]);

  const aliasesOf = useMemo<DoorAlias[]>(() => (result?.employees.unmatched ?? []).flatMap((u) => (picked[`${u.externalId}|${u.name}`] ? [{ externalId: u.externalId, externalName: u.name, employeeId: picked[`${u.externalId}|${u.name}`] }] : [])), [result, picked]);

  const run = async (dryRun: boolean, over?: { mapping?: DoorMapping; statusInclude?: string[] | null; doorsInclude?: string[] | null; switchSource?: boolean }) => {
    if (!file) return null;
    const m = over?.mapping ?? mapping;
    const si = over && "statusInclude" in over ? over.statusInclude : statusInclude;
    const di = over && "doorsInclude" in over ? over.doorsInclude : doorsInclude;
    return doorImportApi.run(file, { dryRun, mapping: m, rules: { ...rules, statusInclude: si ?? undefined, doorsInclude: di ?? undefined } as Partial<DoorRules>, aliases: aliasesOf, switchSource: over?.switchSource ?? switchSource });
  };
  const adopt = (r: DoorImportResult) => { setResult(r); setMapping(r.mapping); setRules(r.rules); };

  const preview = async (over?: Parameters<typeof run>[1]) => {
    try {
      setBusy(true);
      const r = await run(true, over);
      if (r) { adopt(r); setOpen(true); }
    } catch (error) { toast.error(t("reports:doorImport.previewFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const start = () => { setMapping({}); setRules({}); setStatusInclude(null); setDoorsInclude(null); setPicked({}); preview({ mapping: {}, statusInclude: null, doorsInclude: null }); };
  const confirm = async () => {
    try {
      setBusy(true);
      const r = await run(false);
      if (r) {
        toast.success(t("reports:doorImport.done", { days: r.days.total, employees: r.employees.eligible }));
        setOpen(false); setFile(null); setResult(null); loadAliases(); onDone();
      }
    } catch (error) { toast.error(t("reports:doorImport.importFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };

  const toggle = (list: { value: string; included: boolean }[], current: string[] | null, value: string, on: boolean) => {
    const base = current ?? list.filter((x) => x.included).map((x) => x.value);
    return on ? [...new Set([...base, value])] : base.filter((v) => v !== value);
  };
  const reasonText = (key: string) => t(`reports:doorImport.reason.${key}`);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("reports:doorImport.title")}</CardTitle>
        <CardDescription>{t("reports:doorImport.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-2">
            <Label htmlFor="doorImportFile">{t("reports:leave.fileLabel")}</Label>
            <Input id="doorImportFile" type="file" accept=".xls,.xlsx,.csv" className="w-64" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>
          <Button disabled={!file || busy} onClick={start}><Upload className="mr-2 h-4 w-4" />{busy ? t("reports:leave.importing") : t("reports:leave.previewButton")}</Button>
          <Button variant="outline" onClick={async () => { const url = URL.createObjectURL(await doorImportApi.template()); const a = document.createElement("a"); a.href = url; a.download = "door-punch-import-template.xlsx"; a.click(); URL.revokeObjectURL(url); }}>
            <FileDown className="mr-2 h-4 w-4" />{t("reports:doorImport.downloadTemplate")}
          </Button>
        </div>
        {saved.length > 0 && (
          <details className="rounded-md border p-3 text-sm">
            <summary className="cursor-pointer font-medium">{t("reports:doorImport.savedAliases", { count: saved.length })}</summary>
            <p className="mt-1 text-xs text-muted-foreground">{t("reports:doorImport.savedAliasesHint")}</p>
            <ul className="mt-2 space-y-1">
              {saved.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2">
                  <span><span className="font-mono text-xs">{a.externalId}</span>{a.externalName && <span className="ml-1">{a.externalName}</span>} → {a.employeeName ?? a.employeeId}<span className="ml-1 text-xs text-muted-foreground">{a.employeeId}</span></span>
                  <Button size="icon" variant="ghost" className="h-7 w-7" onClick={async () => { try { await doorImportApi.deleteAlias(a.id); loadAliases(); } catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); } }}><Trash2 className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("reports:doorImport.previewTitle")}</DialogTitle>
            <DialogDescription>{t("reports:doorImport.previewHint")}</DialogDescription>
          </DialogHeader>
          {result && (
            <div className="space-y-5">
              {/* 1. 欄位對應 */}
              <section className="space-y-2">
                <h4 className="text-sm font-semibold">{t("reports:doorImport.stepMapping")}</h4>
                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {FIELDS.map((f) => (
                    <div key={f} className="space-y-1">
                      <Label className="text-xs">{t(`reports:doorImport.field.${f}`)}</Label>
                      <Select value={mapping[f] ? result.headers.find((h) => normHeader(h) === normHeader(mapping[f]!)) ?? NONE : NONE}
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
                <p className="text-xs text-muted-foreground">{t("reports:doorImport.mappingHint")}</p>
              </section>

              {/* 2. 清理規則 */}
              <section className="space-y-3">
                <h4 className="text-sm font-semibold">{t("reports:doorImport.stepRules")}</h4>
                <div className="flex flex-wrap gap-6 text-sm">
                  <div className="space-y-1">
                    <Label className="text-xs">{t("reports:doorImport.statusFilter")}</Label>
                    <div className="space-y-1">
                      {result.statuses.length === 0 && <span className="text-xs text-muted-foreground">{t("reports:doorImport.noStatusColumn")}</span>}
                      {result.statuses.map((s) => (
                        <label key={s.value || "_"} className="flex items-center gap-2">
                          <Checkbox checked={s.included} onCheckedChange={(on) => { const next = toggle(result.statuses, statusInclude, s.value, !!on); setStatusInclude(next); preview({ statusInclude: next }); }} />
                          <span>{s.value || t("reports:doorImport.empty")}</span><span className="text-xs text-muted-foreground">{s.count}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  {result.doors.length > 1 && (
                    <div className="space-y-1">
                      <Label className="text-xs">{t("reports:doorImport.doorFilter")}</Label>
                      <div className="space-y-1">
                        {result.doors.map((d) => (
                          <label key={d.value || "_"} className="flex items-center gap-2">
                            <Checkbox checked={d.included} onCheckedChange={(on) => { const next = toggle(result.doors, doorsInclude, d.value, !!on); setDoorsInclude(next); preview({ doorsInclude: next }); }} />
                            <span>{d.value || t("reports:doorImport.empty")}</span><span className="text-xs text-muted-foreground">{d.count}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label className="text-xs">{t("reports:doorImport.dedupeSeconds")}</Label>
                    <Input className="h-8 w-24" type="number" min={0} value={rules.dedupeSeconds ?? 60} onChange={(e) => setRules({ ...rules, dedupeSeconds: Number(e.target.value) })} onBlur={() => preview()} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">{t("reports:doorImport.singleMinutes")}</Label>
                    <Input className="h-8 w-24" type="number" min={0} value={rules.singlePunchMinutes ?? 5} onChange={(e) => setRules({ ...rules, singlePunchMinutes: Number(e.target.value) })} onBlur={() => preview()} />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">{t("reports:doorImport.rulesHint")}</p>
              </section>

              {/* 3. 統計 */}
              <section className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline">{t("reports:doorImport.stat.rows", { count: result.rows.valid })}</Badge>
                {result.rows.mergedDuplicates > 0 && <Badge variant="outline">{t("reports:doorImport.stat.merged", { count: result.rows.mergedDuplicates })}</Badge>}
                {(result.rows.filteredStatus + result.rows.filteredDoor) > 0 && <Badge variant="outline">{t("reports:doorImport.stat.filtered", { count: result.rows.filteredStatus + result.rows.filteredDoor })}</Badge>}
                {result.rows.invalidCount > 0 && <Badge variant="outline" className="border-red-300 text-red-700">{t("reports:doorImport.stat.invalid", { count: result.rows.invalidCount })}</Badge>}
                <Badge className="bg-green-700 hover:bg-green-700">{t("reports:doorImport.stat.employees", { count: result.employees.eligible })}</Badge>
                <Badge className="bg-green-700 hover:bg-green-700">{t("reports:doorImport.stat.days", { count: result.days.total })}</Badge>
                {result.days.missing > 0 && <Badge variant="outline" className="border-amber-300 text-amber-800">{t("reports:doorImport.stat.missing", { count: result.days.missing })}</Badge>}
                {result.days.skippedEdited > 0 && <Badge variant="outline">{t("reports:doorImport.stat.edited", { count: result.days.skippedEdited })}</Badge>}
                {result.days.skippedLocked > 0 && <Badge variant="outline" className="border-amber-300 text-amber-800">{t("reports:doorImport.stat.locked", { count: result.days.skippedLocked })}</Badge>}
                {result.employees.viaName > 0 && <Badge variant="outline">{t("reports:doorImport.stat.viaName", { count: result.employees.viaName })}</Badge>}
                {result.days.dateFrom && <Badge variant="outline">{result.days.dateFrom} ~ {result.days.dateTo}</Badge>}
              </section>

              {/* 4. 考勤來源 */}
              {(result.employees.switchable.length > 0 || result.employees.conflicts.length > 0) && (
                <section className="space-y-2 rounded-md border p-3 text-sm">
                  <h4 className="font-semibold">{t("reports:doorImport.stepSource")}</h4>
                  {result.employees.switchable.length > 0 && (
                    <label className="flex items-start gap-2">
                      <Checkbox checked={switchSource} onCheckedChange={(on) => { setSwitchSource(!!on); preview({ switchSource: !!on }); }} />
                      <span>{t("reports:doorImport.switchSource", { count: result.employees.switchable.length })}<span className="block text-xs text-muted-foreground">{t("reports:doorImport.switchHint")}</span></span>
                    </label>
                  )}
                  {result.employees.conflicts.filter((c) => c.reason !== "needSwitch").length > 0 && (
                    <ul className="space-y-0.5 text-xs">
                      {result.employees.conflicts.filter((c) => c.reason !== "needSwitch").map((c) => <li key={c.employeeId}><span className="font-medium">{c.name}</span> <span className="text-muted-foreground">{c.employeeId}</span>：{reasonText(c.reason)}</li>)}
                    </ul>
                  )}
                </section>
              )}

              {/* 5. 對不上的員工 */}
              {result.employees.unmatched.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-sm font-semibold text-amber-800">{t("reports:doorImport.stepUnmatched", { count: result.employees.unmatched.length })}</h4>
                  <p className="text-xs text-muted-foreground">{t("reports:doorImport.unmatchedHint")}</p>
                  <Table>
                    <TableHeader><TableRow><TableHead>{t("reports:doorImport.field.employeeNo")}</TableHead><TableHead>{t("reports:doorImport.field.name")}</TableHead><TableHead className="text-right">{t("reports:doorImport.punches")}</TableHead><TableHead>{t("reports:doorImport.whyNot")}</TableHead><TableHead>{t("reports:doorImport.assign")}</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {result.employees.unmatched.map((u) => {
                        const key = `${u.externalId}|${u.name}`;
                        return (
                          <TableRow key={key}>
                            <TableCell className="font-mono text-xs">{u.externalId}</TableCell>
                            <TableCell>{u.name}</TableCell>
                            <TableCell className="text-right tabular-nums">{u.count}</TableCell>
                            <TableCell className="text-xs">{reasonText(u.reason)}</TableCell>
                            <TableCell>
                              <Select value={picked[key] ?? NONE} onValueChange={(v) => setPicked({ ...picked, [key]: v === NONE ? "" : v })}>
                                <SelectTrigger className="h-8 w-56"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value={NONE}>{t("reports:doorImport.skipThem")}</SelectItem>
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
                  {aliasesOf.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => preview()}><RefreshCw className="mr-1 h-4 w-4" />{t("reports:doorImport.applyAssign")}</Button>}
                </section>
              )}

              {/* 6. 結果範例 */}
              {result.sample.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-sm font-semibold">{t("reports:doorImport.sampleTitle", { count: result.sample.length })}</h4>
                  <div className="max-h-56 overflow-auto rounded-md border">
                    <Table>
                      <TableHeader><TableRow><TableHead>{t("reports:doorImport.employee")}</TableHead><TableHead>{t("reports:doorImport.date")}</TableHead><TableHead>{t("reports:doorImport.shift")}</TableHead><TableHead>{t("reports:doorImport.clockIn")}</TableHead><TableHead>{t("reports:doorImport.clockOut")}</TableHead><TableHead>{t("reports:doorImport.result")}</TableHead></TableRow></TableHeader>
                      <TableBody>
                        {result.sample.map((d) => (
                          <TableRow key={`${d.employeeId}${d.date}`}>
                            <TableCell>{d.name}</TableCell><TableCell className="tabular-nums">{d.date}</TableCell>
                            <TableCell className="text-xs tabular-nums">{d.shiftStart ? `${hhmm(d.shiftStart)}–${hhmm(d.shiftEnd)}` : "—"}</TableCell>
                            <TableCell className="tabular-nums">{hhmm(d.clockIn)}</TableCell><TableCell className="tabular-nums">{hhmm(d.clockOut)}</TableCell>
                            <TableCell>{d.status === "normal" ? <Badge variant="outline">{t("reports:doorImport.normal")}</Badge> : <Badge variant="outline" className="border-amber-300 text-amber-800">{t("reports:doorImport.missing")}</Badge>}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </section>
              )}
              {result.rows.invalid.length > 0 && <p className="text-xs text-red-700">{t("reports:doorImport.invalidRows", { rows: result.rows.invalid.slice(0, 5).map((r) => `${r.row}`).join("、") })}</p>}
              <p className="text-xs text-muted-foreground">{t("reports:doorImport.footer")}</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy || !result || result.days.total === 0} onClick={confirm}>{t("reports:doorImport.confirm", { count: result?.days.total ?? 0 })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default DoorImportPanel;
