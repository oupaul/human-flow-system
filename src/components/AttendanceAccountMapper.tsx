import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { attendanceAccountApi, MappingRow } from "@/services/attendanceAccountApi";

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
const selectable = (r: MappingRow) => r.status === "ok" || r.status === "changed";

// 批次設定員工的「考勤帳號」：從外部系統匯出檔自動比對（帳號＋姓名），或貼上兩欄文字；先預覽再確認
const AttendanceAccountMapper = ({ embedded = false, onDone }: { embedded?: boolean; onDone?: () => void }) => {
  const { t } = useTranslation(["reports", "common"]);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [rows, setRows] = useState<MappingRow[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const run = async (source: { text?: string; file?: File | null }) => {
    try {
      setBusy(true);
      const result = await attendanceAccountApi.preview(source);
      setRows(result);
      // 預設勾選可直接設定的；要取代原本帳號的需要自己勾
      setPicked(new Set(result.filter((r) => r.status === "ok").map((r) => r.employeeId!)));
    } catch (error) {
      toast.error(t("reports:accountMap.previewFailed"), { description: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!rows) return;
    const assignments = rows.filter((r) => selectable(r) && picked.has(r.employeeId!)).map((r) => ({ employeeId: r.employeeId!, account: r.account }));
    try {
      setBusy(true);
      const result = await attendanceAccountApi.apply(assignments);
      toast.success(t("reports:accountMap.done", { count: result.count }));
      setRows(null); setFile(null); setText("");
      onDone?.();
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);
  const toggle = (id: string, on: boolean) => setPicked((s) => { const next = new Set(s); if (on) next.add(id); else next.delete(id); return next; });
  const variant = (s: MappingRow["status"]) => (s === "ok" ? "default" : s === "same" ? "secondary" : s === "changed" ? "outline" : "destructive");

  const body = (
      <div className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="accountMapFile">{t("reports:accountMap.fromFile")}</Label>
            <div className="flex items-center gap-2">
              <Input id="accountMapFile" type="file" accept=".xls,.xlsx" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              <Button disabled={!file || busy} onClick={() => run({ file })}>{t("reports:accountMap.match")}</Button>
            </div>
            <p className="text-xs text-muted-foreground">{t("reports:accountMap.fileHint")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="accountMapText">{t("reports:accountMap.fromText")}</Label>
            <Textarea id="accountMapText" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("reports:accountMap.textPlaceholder")} />
            <Button disabled={!text.trim() || busy} onClick={() => run({ text })}>{t("reports:accountMap.match")}</Button>
          </div>
        </div>

        {rows && (
          <div className="space-y-2">
            <p className="text-sm">{t("reports:accountMap.summary", { ok: counts.ok ?? 0, same: counts.same ?? 0, changed: counts.changed ?? 0, problem: (counts.unmatched ?? 0) + (counts.ambiguous ?? 0) + (counts.conflict ?? 0) })}</p>
            <div className="max-h-96 overflow-auto rounded-md border">
              <Table>
                <TableHeader><TableRow>
                  <TableHead className="w-10" /><TableHead>{t("reports:accountMap.input")}</TableHead><TableHead>{t("reports:accountMap.account")}</TableHead>
                  <TableHead>{t("reports:accountMap.employee")}</TableHead><TableHead>{t("reports:accountMap.current")}</TableHead><TableHead>{t("common:table.status")}</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {rows.map((r, i) => (
                    <TableRow key={`${r.key}|${r.account}|${i}`}>
                      <TableCell>{selectable(r) && <Checkbox checked={picked.has(r.employeeId!)} onCheckedChange={(v) => toggle(r.employeeId!, v === true)} />}</TableCell>
                      <TableCell>{r.key}</TableCell>
                      <TableCell className="font-mono text-xs">{r.account}</TableCell>
                      <TableCell>{r.employeeName ? `${r.employeeName}（${r.employeeId}）` : "—"}</TableCell>
                      <TableCell className="font-mono text-xs">{r.current ?? "—"}</TableCell>
                      <TableCell><Badge variant={variant(r.status)}>{t(`reports:accountMap.status.${r.status}`)}{r.heldBy ? `：${r.heldBy}` : ""}</Badge></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="flex items-center gap-2">
              <Button disabled={busy || picked.size === 0} onClick={apply}>{t("reports:accountMap.apply", { count: picked.size })}</Button>
              <Button variant="outline" onClick={() => setRows(null)}>{t("common:actions.cancel")}</Button>
            </div>
          </div>
        )}
      </div>
  );

  if (embedded) return body;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("reports:accountMap.title")}</CardTitle>
        <CardDescription>{t("reports:accountMap.description")}</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
};

export default AttendanceAccountMapper;
