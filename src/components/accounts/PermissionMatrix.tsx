import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ChevronDown, Download, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { permissionsApi } from "@/services/permissionsApi";
import { PermissionCatalog, PermissionLevel, PermissionRole } from "@/types/permissions";

const ALL = "all";
const LEVEL_STYLE: Record<PermissionLevel, string> = {
  all: "bg-green-100 text-green-800", dept: "bg-amber-100 text-amber-800", self: "bg-sky-100 text-sky-800", none: "text-slate-500",
};
const LEVEL_MARK: Record<PermissionLevel, string> = { all: "●", dept: "◐", self: "○", none: "—" };
const LEVELS: PermissionLevel[] = ["all", "dept", "self", "none"];

// 權限對照表（管理員）：每個功能在四種角色的存取範圍。資料來自後端的「權限目錄」，
// 而那份目錄有自動測試用真實帳號逐項驗證，所以這張表和系統實際的擋與放行一致
const PermissionMatrix = () => {
  const { t } = useTranslation(["accounts", "common"]);
  const [catalog, setCatalog] = useState<PermissionCatalog | null>(null);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<string>(ALL);
  const [onlyAllowed, setOnlyAllowed] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    permissionsApi.get().then(setCatalog).catch((error) => toast.error(t("accounts:matrix.loadFailed"), { description: error instanceof Error ? error.message : undefined }));
  }, [t]);

  const label = (group: string, key: string) => t(`accounts:permissions.items.${group}.${key}`, { defaultValue: `${group}.${key}` });
  const groupLabel = (group: string) => t(`accounts:permissions.groups.${group}`, { defaultValue: group });
  const levelText = (l: PermissionLevel) => t(`accounts:matrix.level.${l}`);
  const notesText = (notes: string[]) => notes.map((n) => t(`accounts:permissions.notes.${n}`, { defaultValue: n }));

  const groups = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    return catalog.groups.map((g) => ({
      ...g,
      items: g.items.filter((i) => (!q || `${label(g.key, i.key)} ${groupLabel(g.key)}`.toLowerCase().includes(q))
        && (!(onlyAllowed && role !== ALL) || i.levels[role as PermissionRole] !== "none")),
    })).filter((g) => g.items.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, query, role, onlyAllowed, t]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  const exportCsv = () => {
    if (!catalog) return;
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [[t("accounts:matrix.function"), ...catalog.roles.map((r) => t(`common:role.${r}`)), t("accounts:matrix.conditions")]];
    for (const g of groups) for (const i of g.items) rows.push([`${groupLabel(g.key)} / ${label(g.key, i.key)}`, ...catalog.roles.map((r) => levelText(i.levels[r])), notesText(i.notes).join("; ")]);
    const blob = new Blob(["﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "permissions.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  if (!catalog) return null;
  const highlighted = (r: PermissionRole) => role === r;

  return (
    <div className="permission-print space-y-4">
      <Card className="print:border-0 print:shadow-none">
        <CardHeader className="print:px-0">
          <CardTitle className="text-base">{t("accounts:matrix.title")}</CardTitle>
          <CardDescription className="print:hidden">{t("accounts:matrix.description")}</CardDescription>
          <p className="hidden text-xs text-muted-foreground print:block">{t("accounts:matrix.printedAt", { at: new Date().toLocaleString() })}</p>
        </CardHeader>
        <CardContent className="space-y-4 print:px-0">
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            <Input className="w-56" placeholder={t("accounts:matrix.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
            <Select value={role} onValueChange={(v) => { setRole(v); if (v === ALL) setOnlyAllowed(false); }}>
              <SelectTrigger className="w-44"><SelectValue placeholder={t("accounts:matrix.highlight")} /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t("accounts:matrix.allRoles")}</SelectItem>
                {catalog.roles.map((r) => <SelectItem key={r} value={r}>{t(`common:role.${r}`)}</SelectItem>)}
              </SelectContent>
            </Select>
            <label className={cn("flex items-center gap-2 text-sm", role === ALL && "opacity-50")}>
              <Checkbox checked={onlyAllowed} disabled={role === ALL} onCheckedChange={(v) => setOnlyAllowed(v === true)} />{t("accounts:matrix.onlyAllowed")}
            </label>
            <span className="text-xs text-muted-foreground">{t("accounts:matrix.count", { count: total })}</span>
            <div className="ml-auto flex gap-2">
              <Button variant="outline" size="sm" onClick={exportCsv}><Download className="mr-1 h-4 w-4" />{t("accounts:matrix.exportCsv")}</Button>
              <Button variant="outline" size="sm" onClick={() => window.print()}><Printer className="mr-1 h-4 w-4" />{t("accounts:matrix.print")}</Button>
            </div>
          </div>

          <div className="space-y-1 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t("accounts:matrix.legendTitle")}</span>
              {LEVELS.map((l) => (
                <span key={l} className={cn("rounded px-2 py-0.5", LEVEL_STYLE[l], l === "none" && "border")} title={t(`accounts:matrix.levelHint.${l}`)}>{LEVEL_MARK[l]} {levelText(l)} <span className="opacity-80">{t(`accounts:matrix.levelHint.${l}`)}</span></span>
              ))}
            </div>
            <p>{t("accounts:matrix.legendDeptNote")}</p>
          </div>

          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="sticky top-0 z-10 bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">{t("accounts:matrix.function")}</th>
                  {catalog.roles.map((r) => <th key={r} className={cn("w-28 px-3 py-2 text-center", highlighted(r) && "bg-primary/10 text-foreground")}>{t(`common:role.${r}`)}</th>)}
                  <th className="px-3 py-2">{t("accounts:matrix.conditions")}</th>
                </tr>
              </thead>
              {groups.length === 0 && <tbody><tr><td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">{t("accounts:matrix.noResult")}</td></tr></tbody>}
              {groups.map((g) => (
                <tbody key={g.key}>
                  <tr className="border-t bg-muted/40">
                    <td colSpan={6} className="px-3 py-1.5">
                      <button type="button" className="flex items-center gap-1 text-sm font-semibold" aria-expanded={!collapsed[g.key]} onClick={() => setCollapsed({ ...collapsed, [g.key]: !collapsed[g.key] })}>
                        <ChevronDown className={cn("h-4 w-4 transition-transform print:hidden", collapsed[g.key] && "-rotate-90")} />{groupLabel(g.key)}<span className="text-xs font-normal text-muted-foreground">（{g.items.length}）</span>
                      </button>
                    </td>
                  </tr>
                  {g.items.map((i) => (
                    <tr key={`${g.key}.${i.key}`} className={cn("border-t", collapsed[g.key] && "hidden print:table-row")}>
                      <td className="px-3 py-1.5">{label(g.key, i.key)}</td>
                      {catalog.roles.map((r) => (
                        <td key={r} className={cn("px-2 py-1 text-center", highlighted(r) && "bg-primary/5")}>
                          <span className={cn("inline-block min-w-[4.5rem] rounded px-2 py-0.5 text-xs", LEVEL_STYLE[i.levels[r]])} title={t(`accounts:matrix.levelHint.${i.levels[r]}`)}>{LEVEL_MARK[i.levels[r]]} {levelText(i.levels[r])}</span>
                        </td>
                      ))}
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">{notesText(i.notes).map((n, idx) => <p key={idx}>・{n}</p>)}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default PermissionMatrix;
