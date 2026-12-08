import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ExternalLink, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { payrollApi } from "@/services/payrollApi";
import { OfficialBracketPreview, OfficialBracketType } from "@/types/payroll";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}

const money = (n: number) => n.toLocaleString();
const SHOWN = 12; // 差異清單最多先列幾個金額

// 從官方開放資料更新投保級距：先看預覽，勾選要匯入的項目，確認後才寫入
const OfficialBracketsDialog = ({ open, onOpenChange, onImported }: Props) => {
  const { t } = useTranslation(["payroll", "common"]);
  const [results, setResults] = useState<OfficialBracketPreview[] | null>(null);
  const [checked, setChecked] = useState<Set<OfficialBracketType>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setResults(null);
    setError(null);
    payrollApi.previewOfficialBrackets()
      .then(({ results: list }) => {
        if (cancelled) return;
        setResults(list);
        // 有新版或內容不同的預設勾選；已匯入、比現有更舊的不勾
        setChecked(new Set(list.filter((r) => r.ok && (r.status === "new" || r.status === "differs")).map((r) => r.type)));
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : t("common:common.loadFailed")); });
    return () => { cancelled = true; };
  }, [open, t]);

  const toggle = (type: OfficialBracketType, on: boolean) => setChecked((prev) => {
    const next = new Set(prev);
    if (on) next.add(type); else next.delete(type);
    return next;
  });

  const submit = async () => {
    const selections = (results ?? []).flatMap((r) => (r.ok && checked.has(r.type) ? [{ type: r.type, hash: r.hash }] : []));
    try {
      setBusy(true);
      const result = await payrollApi.importOfficialBrackets(selections);
      toast.success(t("payroll:official.done", { count: selections.length }), { description: result.message });
      onOpenChange(false);
      onImported();
    } catch (e) {
      toast.error(t("payroll:official.failed"), { description: e instanceof Error ? e.message : undefined, duration: 10000 });
    } finally {
      setBusy(false);
    }
  };

  const amounts = (list: number[]) => `${list.slice(0, SHOWN).map(money).join("、")}${list.length > SHOWN ? t("payroll:official.more", { count: list.length - SHOWN }) : ""}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("payroll:official.title")}</DialogTitle>
          <DialogDescription>{t("payroll:official.description")}</DialogDescription>
        </DialogHeader>

        {!results && !error && (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("payroll:official.loading")}</div>
        )}
        {error && <p className="py-4 text-sm text-red-600">{error}</p>}

        <div className="max-h-[60vh] space-y-3 overflow-auto">
          {results?.map((r) => (
            <div key={r.type} className="space-y-2 rounded-md border p-3 text-sm">
              {r.ok === false ? (
                <>
                  <div className="font-medium">{r.label}</div>
                  <p className="text-red-600">{t("payroll:official.fetchFailed")}：{r.error}</p>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Checkbox id={`official-${r.type}`} checked={checked.has(r.type)} disabled={r.status === "imported" || busy} onCheckedChange={(v) => toggle(r.type, v === true)} />
                    <label htmlFor={`official-${r.type}`} className="font-medium">{r.label}</label>
                    <Badge variant={r.status === "new" ? "default" : "outline"}>{t(`payroll:official.status.${r.status}`)}</Badge>
                    <span className="text-xs text-muted-foreground">{r.provider}</span>
                    <a href={r.page} target="_blank" rel="noreferrer" className="ml-auto flex items-center text-xs text-blue-700 hover:underline">
                      {t("payroll:official.source")}<ExternalLink className="ml-1 h-3 w-3" />
                    </a>
                  </div>
                  <div className="text-muted-foreground">
                    {t("payroll:official.summary", { date: r.effectiveDate, count: r.count, min: money(r.min), max: money(r.max) })}
                  </div>
                  <div className="text-muted-foreground">
                    {r.current.effectiveDate
                      ? t("payroll:official.current", { date: r.current.effectiveDate, count: r.current.count })
                      : t("payroll:official.noCurrent")}
                  </div>
                  {r.status === "older" && <p className="text-amber-700">{t("payroll:official.olderWarning")}</p>}
                  {r.status === "differs" && <p className="text-amber-700">{t("payroll:official.differsWarning")}</p>}
                  {r.added.length > 0 && r.status !== "imported" && <p>{t("payroll:official.added", { count: r.added.length })}：{amounts(r.added)}</p>}
                  {r.removed.length > 0 && r.status !== "imported" && <p>{t("payroll:official.removed", { count: r.removed.length })}：{amounts(r.removed)}</p>}
                  {r.status === "new" && r.added.length === 0 && r.removed.length === 0 && <p className="text-muted-foreground">{t("payroll:official.sameAmounts")}</p>}
                </>
              )}
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t("payroll:official.note")}</p>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
          <Button onClick={submit} disabled={busy || checked.size === 0}>{t("payroll:official.import", { count: checked.size })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default OfficialBracketsDialog;
