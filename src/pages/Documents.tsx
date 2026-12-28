import RevokedNotice from "@/components/RevokedNotice";
import { usePermissions } from "@/hooks/usePermissions";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Download, Pencil, Plus, RefreshCw, Trash2, Undo2, CheckCheck, X } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import DocumentDialog, { DocumentDialogMode } from "@/components/documents/DocumentDialog";
import { employeeApi } from "@/services/employeeApi";
import { employeeDocumentApi } from "@/services/employeeDocumentApi";
import { DOC_TYPES, DocState, EmployeeDocument } from "@/types/employeeDocument";
import { Employee } from "@/types/employee";

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
type StateFilter = "all" | "attention" | DocState;
const STATE_FILTERS: StateFilter[] = ["all", "attention", "expired", "soon", "ok", "done"];

export const StateBadge = ({ doc }: { doc: Pick<EmployeeDocument, "state" | "daysLeft"> }) => {
  const { t } = useTranslation("documents");
  if (doc.state === "done") return <Badge variant="outline" className="border-green-300 bg-green-50 text-green-800">{t("badge.done")}</Badge>;
  if (doc.state === "expired") return <Badge variant="destructive">{t("badge.expired", { days: -doc.daysLeft })}</Badge>;
  if (doc.daysLeft === 0) return <Badge variant="destructive">{t("badge.today")}</Badge>;
  if (doc.state === "soon") return <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800">{t("badge.soon", { days: doc.daysLeft })}</Badge>;
  return <span className="text-xs text-muted-foreground">{t("badge.ok", { days: doc.daysLeft })}</span>;
};

// 合約與證照：員工的定期契約、試用期、工作證、專業證照等有到期日的文件（只有人資與管理員）
const DocumentsPage = () => {
  const { t } = useTranslation(["documents", "common"]);
  const [searchParams, setSearchParams] = useSearchParams();
  const employeeFilter = searchParams.get("employeeId") ?? "";
  const [docs, setDocs] = useState<EmployeeDocument[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [state, setState] = useState<StateFilter>((searchParams.get("state") as StateFilter) || "all");
  const [dialog, setDialog] = useState<DocumentDialogMode | null>(null);
  const [resolving, setResolving] = useState<EmployeeDocument | null>(null);
  const [resolveNote, setResolveNote] = useState("");
  const [deleting, setDeleting] = useState<EmployeeDocument | null>(null);

  const load = useCallback(async () => {
    try { setDocs(await employeeDocumentApi.list()); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { load(); employeeApi.getEmployees().then((list) => setEmployees(list.filter((e) => e.active))).catch(() => setEmployees([])); }, [load]);

  const counts = useMemo(() => ({ expired: docs.filter((d) => d.state === "expired" && d.employeeActive).length, soon: docs.filter((d) => d.state === "soon" && d.employeeActive).length }), [docs]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter((d) =>
      (!employeeFilter || d.employeeId === employeeFilter)
      && (type === "all" || d.docType === type)
      && (state === "all" || (state === "attention" ? d.state === "expired" || d.state === "soon" : d.state === state))
      && (!q || `${d.employeeName}${d.employeeId}${d.title}`.toLowerCase().includes(q)));
  }, [docs, query, type, state, employeeFilter]);
  const filteredName = employeeFilter ? docs.find((d) => d.employeeId === employeeFilter)?.employeeName ?? employeeFilter : "";

  const download = async (doc: EmployeeDocument) => {
    try { window.open(URL.createObjectURL(await employeeDocumentApi.download(doc.id)), "_blank"); }
    catch (error) { toast.error(t("documents:downloadFailed"), { description: errorText(error) }); }
  };
  const act = async (fn: () => Promise<unknown>, success: string) => {
    try { await fn(); toast.success(success); await load(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-bold tracking-tight">{t("documents:title")}</h1>
          <p className="text-sm text-muted-foreground">{t("documents:description")}</p>
        </div>
        <Button className="bg-hrms-accent" onClick={() => setDialog({ kind: "add", employeeId: employeeFilter || undefined })}><Plus className="mr-2 h-4 w-4" />{t("documents:add")}</Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("documents:title")}</CardTitle>
          <CardDescription className="flex flex-wrap items-center gap-2">
            {counts.expired > 0 && <button type="button" onClick={() => setState("expired")}><Badge variant="destructive">{t("documents:summary.expired", { count: counts.expired })}</Badge></button>}
            {counts.soon > 0 && <button type="button" onClick={() => setState("soon")}><Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800">{t("documents:summary.soon", { count: counts.soon })}</Badge></button>}
            {counts.expired === 0 && counts.soon === 0 && <span>{t("documents:summary.clear")}</span>}
            <span className="ml-auto text-xs">{t("documents:count", { count: shown.length })}</span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input className="h-9 w-72" placeholder={t("documents:filters.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="h-9 w-40"><SelectValue placeholder={t("documents:filters.type")} /></SelectTrigger>
              <SelectContent><SelectItem value="all">{t("documents:state.all")}</SelectItem>{DOC_TYPES.map((k) => <SelectItem key={k} value={k}>{t(`documents:type.${k}`)}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={state} onValueChange={(v) => setState(v as StateFilter)}>
              <SelectTrigger className="h-9 w-56"><SelectValue placeholder={t("documents:filters.state")} /></SelectTrigger>
              <SelectContent>{STATE_FILTERS.map((k) => <SelectItem key={k} value={k}>{t(`documents:state.${k}`)}</SelectItem>)}</SelectContent>
            </Select>
            {employeeFilter && (
              <Badge variant="secondary" className="gap-1">{t("documents:filters.onlyEmployee", { name: filteredName })}
                <button type="button" aria-label={t("documents:filters.clearEmployee")} onClick={() => { searchParams.delete("employeeId"); setSearchParams(searchParams); }}><X className="h-3 w-3" /></button></Badge>
            )}
            <Button size="sm" variant="ghost" onClick={load}><RefreshCw className="h-4 w-4" /></Button>
          </div>
          <div className="rounded-md border">
            <Table>
              <TableHeader><TableRow>
                {(["employee", "type", "title", "period", "status", "attachment"] as const).map((k) => <TableHead key={k}>{t(`documents:columns.${k}`)}</TableHead>)}
                <TableHead className="text-right">{t("documents:columns.actions")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {shown.length === 0 && <TableRow><TableCell colSpan={7} className="h-20 text-center text-muted-foreground">{t("documents:empty")}</TableCell></TableRow>}
                {shown.map((d) => (
                  <TableRow key={d.id} className={d.state === "done" || !d.employeeActive ? "text-muted-foreground" : ""}>
                    <TableCell><span className="font-medium">{d.employeeName}</span> <span className="text-xs text-muted-foreground">{d.employeeId}</span>
                      {d.department && <span className="block text-xs text-muted-foreground">{d.department}{!d.employeeActive && ` · ${t("documents:inactive")}`}</span>}</TableCell>
                    <TableCell className="whitespace-nowrap">{t(`documents:type.${d.docType}`)}</TableCell>
                    <TableCell className="max-w-[16rem]"><span title={d.notes ?? ""}>{d.title}</span>
                      {d.state === "done" && d.resolveNote && <span className="block text-xs text-muted-foreground">{d.resolveNote}</span>}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs tabular-nums">{d.startDate ? `${d.startDate} ~ ` : "~ "}{d.endDate}</TableCell>
                    <TableCell><StateBadge doc={d} /></TableCell>
                    <TableCell>{d.hasAttachment ? <Button size="sm" variant="ghost" title={d.attachmentName ?? ""} onClick={() => download(d)}><Download className="mr-1 h-4 w-4" />{t("documents:download")}</Button> : <span className="text-xs text-muted-foreground">{t("documents:noAttachment")}</span>}</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {d.state !== "done" && <Button size="sm" variant="outline" className="mr-1" onClick={() => setDialog({ kind: "renew", doc: d })}>{t("documents:renewButton")}</Button>}
                      <Button size="icon" variant="ghost" title={t("common:actions.edit")} onClick={() => setDialog({ kind: "edit", doc: d })}><Pencil className="h-4 w-4" /></Button>
                      {d.state === "done"
                        ? <Button size="icon" variant="ghost" title={t("documents:resolve.reopen")} onClick={() => act(() => employeeDocumentApi.reopen(d.id), t("documents:resolve.reopened"))}><Undo2 className="h-4 w-4" /></Button>
                        : <Button size="icon" variant="ghost" title={t("documents:resolve.title")} onClick={() => { setResolveNote(""); setResolving(d); }}><CheckCheck className="h-4 w-4" /></Button>}
                      <Button size="icon" variant="ghost" title={t("documents:delete.confirm")} onClick={() => setDeleting(d)}><Trash2 className="h-4 w-4 text-hrms-danger" /></Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <DocumentDialog mode={dialog} employees={employees} onClose={() => setDialog(null)} onSaved={load} />

      <AlertDialog open={!!resolving} onOpenChange={(o) => !o && setResolving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("documents:resolve.title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("documents:resolve.body", { title: resolving?.title, name: resolving?.employeeName })}</AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea rows={2} maxLength={255} placeholder={t("documents:resolve.notePlaceholder")} value={resolveNote} onChange={(e) => setResolveNote(e.target.value)} />
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => resolving && act(() => employeeDocumentApi.resolve(resolving.id, resolveNote), t("documents:resolve.done"))}>{t("documents:resolve.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("documents:delete.title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("documents:delete.body", { title: deleting?.title, name: deleting?.employeeName })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleting && act(() => employeeDocumentApi.remove(deleting.id), t("documents:delete.done"))}>{t("documents:delete.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

// 管理員收回「合約與證照」時只顯示說明
const Documents = () => (usePermissions().can("people.documents") ? <DocumentsPage /> : <RevokedNotice />);

export default Documents;
