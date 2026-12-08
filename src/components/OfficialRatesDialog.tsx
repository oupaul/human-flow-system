import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ExternalLink, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { payrollApi } from "@/services/payrollApi";
import { OfficialRatesPreview } from "@/types/payroll";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}

const id = (group: string, key: string) => `${group}:${key}`;

// 從官方開放資料更新保險費率：先看預覽（每個值標明是直接取用或金額反推），勾選後確認才寫入
const OfficialRatesDialog = ({ open, onOpenChange, onImported }: Props) => {
  const { t } = useTranslation(["payroll", "common"]);
  const [preview, setPreview] = useState<OfficialRatesPreview | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [manual, setManual] = useState<Record<string, string>>({});
  const [manualDate, setManualDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPreview(null);
    setError(null);
    payrollApi.previewOfficialRates()
      .then((data) => {
        if (cancelled) return;
        setPreview(data);
        setManual({});
        setManualDate(data.groups.find((g) => g.ok)?.ok ? (data.groups.find((g) => g.ok) as { effectiveDate: string }).effectiveDate : `${new Date().getFullYear()}-01-01`);
        setChecked(new Set(data.groups.flatMap((g) => (g.ok ? g.items.filter((i) => i.status === "new" || i.status === "differs").map((i) => id(g.group, i.key)) : []))));
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : t("common:common.loadFailed")); });
    return () => { cancelled = true; };
  }, [open, t]);

  const manualCount = Object.values(manual).filter((v) => v.trim() !== "").length;
  const toggle = (key: string, on: boolean) => setChecked((prev) => {
    const next = new Set(prev);
    if (on) next.add(key); else next.delete(key);
    return next;
  });

  const submit = async () => {
    const selections = (preview?.groups ?? []).flatMap((g) => {
      if (!g.ok) return [];
      const keys = g.items.filter((i) => checked.has(id(g.group, i.key))).map((i) => i.key);
      return keys.length ? [{ group: g.group, hash: g.hash, keys }] : [];
    });
    try {
      setBusy(true);
      await payrollApi.importOfficialRates(selections, manualCount > 0 ? { effectiveDate: manualDate, values: manual } : undefined);
      toast.success(t("payroll:officialRates.done", { count: checked.size + manualCount }));
      onOpenChange(false);
      onImported();
    } catch (e) {
      toast.error(t("payroll:official.failed"), { description: e instanceof Error ? e.message : undefined, duration: 10000 });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("payroll:officialRates.title")}</DialogTitle>
          <DialogDescription>{t("payroll:officialRates.description")}</DialogDescription>
        </DialogHeader>

        {!preview && !error && (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("payroll:official.loading")}</div>
        )}
        {error && <p className="py-4 text-sm text-red-600">{error}</p>}

        <div className="max-h-[60vh] space-y-3 overflow-auto">
          {preview?.groups.map((g) => (
            <div key={g.group} className="space-y-2 rounded-md border p-3 text-sm">
              {g.ok === false ? (
                <>
                  <div className="font-medium">{g.label}</div>
                  <p className="text-red-600">{t("payroll:official.fetchFailed")}：{g.error}</p>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{g.label}</span>
                    <span className="text-muted-foreground">{t("payroll:officialRates.effective", { date: g.effectiveDate })}</span>
                    <span className="text-xs text-muted-foreground">{g.provider}</span>
                    <a href={g.page} target="_blank" rel="noreferrer" className="ml-auto flex items-center text-xs text-blue-700 hover:underline">
                      {t("payroll:official.source")}<ExternalLink className="ml-1 h-3 w-3" />
                    </a>
                  </div>
                  <ul className="divide-y">
                    {g.items.map((item) => {
                      const key = id(g.group, item.key);
                      const done = item.status === "imported";
                      return (
                        <li key={item.key} className="flex flex-wrap items-center gap-2 py-2">
                          <Checkbox id={key} checked={checked.has(key)} disabled={done || busy} onCheckedChange={(v) => toggle(key, v === true)} />
                          <label htmlFor={key} className="min-w-[14rem] flex-1">
                            <span>{t(`payroll:rateKeys.${item.key}`, { defaultValue: item.label })}</span>
                            <span className="ml-2 font-semibold tabular-nums">{item.value}</span>
                          </label>
                          <Badge variant={item.basis === "direct" ? "secondary" : "outline"} title={item.evidence}>
                            {t(`payroll:officialRates.basis.${item.basis}`)}
                          </Badge>
                          <span className="text-xs text-muted-foreground">{item.evidence}</span>
                          <span className="ml-auto text-xs">
                            {done ? t("payroll:official.status.imported")
                              : item.previous ? t("payroll:officialRates.previous", { value: item.previous.value, date: item.previous.effectiveDate })
                              : t("payroll:officialRates.noPrevious")}
                          </span>
                          {item.status === "older" && <span className="w-full pl-6 text-xs text-amber-700">{t("payroll:official.olderWarning")}</span>}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          ))}

          {preview && (
            <div className="space-y-1 rounded-md border border-dashed p-3 text-sm">
              <div className="font-medium">{t("payroll:officialRates.manualTitle")}</div>
              <p className="text-xs text-muted-foreground">{t("payroll:officialRates.manualHint")}</p>
              <ul className="space-y-2">
                {preview.manual.map((m) => (
                  <li key={m.key} className="flex flex-wrap items-center gap-2">
                    <label htmlFor={`manual-${m.key}`} className="min-w-[14rem] flex-1">{t(`payroll:rateKeys.${m.key}`, { defaultValue: m.label })}</label>
                    <span className="text-xs text-muted-foreground">
                      {m.current ? t("payroll:officialRates.currentValue", { value: m.current.value, date: m.current.effectiveDate }) : t("payroll:officialRates.notSet")}
                    </span>
                    <Input
                      id={`manual-${m.key}`} type="number" min="0" max="100" step="0.001" className="w-28" disabled={busy}
                      placeholder={m.current ? String(m.current.value) : t("payroll:officialRates.manualPlaceholder")}
                      value={manual[m.key] ?? ""} onChange={(e) => setManual((prev) => ({ ...prev, [m.key]: e.target.value }))}
                    />
                  </li>
                ))}
              </ul>
              <div className="flex items-center gap-2 pt-1">
                <label htmlFor="manualDate" className="text-xs text-muted-foreground">{t("payroll:officialRates.manualDate")}</label>
                <Input id="manualDate" type="date" className="w-44" value={manualDate} onChange={(e) => setManualDate(e.target.value)} />
              </div>
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t("payroll:officialRates.note")}</p>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
          <Button onClick={submit} disabled={busy || checked.size + manualCount === 0}>{t("payroll:official.import", { count: checked.size + manualCount })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default OfficialRatesDialog;
