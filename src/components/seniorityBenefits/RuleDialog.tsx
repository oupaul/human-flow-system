import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SeniorityBenefitRule, SeniorityBenefitRuleFormData, SeniorityBenefitType } from "@/types/seniorityBenefit";

type TierRow = { years: string; amount: string; note: string; split: "one" | "two"; percent: string; gap: string; rawSplits?: { percent: number; afterMonths: number }[] };
const blankTier = (years: string): TierRow => ({ years, amount: "", note: "", split: "one", percent: "70", gap: "3" });

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rule: SeniorityBenefitRule | null;
  onSubmit: (data: SeniorityBenefitRuleFormData) => Promise<void>;
}

const emptyForm = {
  name: "",
  type: "retention_bonus" as SeniorityBenefitType,
  startYears: "3",
  repeatEveryYears: "",
  amount: "",
  remindDaysBefore: "30",
  notifyHr: true,
  active: true,
  notes: "",
  tiers: [] as TierRow[],
  tierRepeat: "none" as "none" | "every",
  tierRepeatEveryYears: "1",
  tierRepeatAmount: "",
};

const RuleDialog = ({ open, onOpenChange, rule, onSubmit }: Props) => {
  const { t } = useTranslation(["seniorityBenefits", "common"]);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(
      rule
        ? {
            name: rule.name,
            type: rule.type,
            startYears: String(rule.startYears),
            repeatEveryYears: rule.repeatEveryYears === null ? "" : String(rule.repeatEveryYears),
            amount: rule.amount === null ? "" : String(rule.amount),
            remindDaysBefore: String(rule.remindDaysBefore),
            notifyHr: rule.notifyHr,
            active: rule.active,
            notes: rule.notes ?? "",
            tiers: (rule.tiers ?? []).map((x): TierRow => {
              const sp = x.splits ?? [];
              const two = sp.length === 2;
              return { years: String(x.years), amount: String(x.amount), note: x.note ?? "", split: sp.length > 1 ? "two" : "one", percent: two ? String(sp[0].percent) : "70", gap: two ? String(sp[1].afterMonths) : "3", rawSplits: sp.length > 2 ? sp : undefined };
            }),
            tierRepeat: rule.tierRepeatEveryYears ? "every" : "none",
            tierRepeatEveryYears: rule.tierRepeatEveryYears ? String(rule.tierRepeatEveryYears) : "1",
            tierRepeatAmount: rule.tierRepeatAmount === null || rule.tierRepeatAmount === undefined ? "" : String(rule.tierRepeatAmount),
          }
        : emptyForm
    );
  }, [open, rule]);

  const set = <K extends keyof typeof emptyForm>(key: K, value: (typeof emptyForm)[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const useTiers = form.tiers.length > 0;
  // 從 Excel 貼上：年資、金額、（說明）；也可貼整張四欄表（年資、旅遊補助、留任獎金、配套說明）——
  // 四欄時，福利類型是「留任獎金」就取第三欄金額，其餘取第二欄。說明裡有「70%/30%」與「間隔 3 個月」時，
  // 自動設成分二次發放；金額是「—」的年資略過
  const pasteTiers = (text: string) => {
    const zh: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    const isAmount = (v: string) => /^[\s$＄,.\d*]+$/.test(v) && /\d/.test(v);
    const parsed = text.split(/\r?\n/).map((line): TierRow | null => {
      const cols = line.split(/\t|，/).map((c) => c.trim());
      if (cols.length < 2) return null;
      const y = /\d+/.test(cols[0]) ? Number(cols[0].match(/\d+/)![0]) : zh[cols[0].replace(/[^一二三四五六七八九十]/g, "")];
      const amountCol = cols.length >= 4 && form.type === "retention_bonus" ? 2 : 1;
      const raw = cols[amountCol] ?? "";
      if (!Number.isInteger(y) || y < 0 || !isAmount(raw)) return null; // 「—」或空白＝這一年沒有
      const amount = Number(raw.replace(/[^\d.]/g, ""));
      const fullNote = cols.slice(amountCol + 1).filter((c) => c && !isAmount(c) && !/^[—-]+$/.test(c)).join(" ").trim();
      const m = fullNote.match(/(\d+)\s*%\s*\/\s*(\d+)\s*%/);
      const gap = fullNote.match(/間隔\s*(\d+)\s*個月/);
      const noteText = fullNote.replace(/[；;]?\s*分二次發放\s*[（(][^）)]*[）)]/, "").trim(); // 分期已設在欄位上，說明裡不重複
      return { ...blankTier(String(y)), amount: String(amount), note: noteText, split: m ? "two" : "one", percent: m ? m[1] : "70", gap: gap ? gap[1] : "3" };
    }).filter((x): x is TierRow => x !== null);
    if (parsed.length > 0) set("tiers", parsed);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSubmit({
        name: form.name.trim(),
        type: form.type,
        startYears: Number(form.startYears),
        repeatEveryYears: form.repeatEveryYears === "" ? null : Number(form.repeatEveryYears),
        amount: form.amount === "" ? null : Number(form.amount),
        remindDaysBefore: Number(form.remindDaysBefore),
        notifyHr: form.notifyHr,
        active: form.active,
        notes: form.notes.trim() || null,
        tiers: useTiers ? form.tiers.map((x) => ({
          years: Number(x.years), amount: Number(x.amount), note: x.note.trim() || null,
          splits: x.rawSplits ?? (x.split === "two" ? [{ percent: Number(x.percent), afterMonths: 0 }, { percent: Math.round((100 - Number(x.percent)) * 100) / 100, afterMonths: Number(x.gap) }] : undefined),
        })) : [],
        tierRepeatEveryYears: useTiers && form.tierRepeat === "every" ? Number(form.tierRepeatEveryYears) : null,
        tierRepeatAmount: useTiers && form.tierRepeat === "every" && form.tierRepeatAmount !== "" ? Number(form.tierRepeatAmount) : null,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{rule ? t("seniorityBenefits:rules.editTitle") : t("seniorityBenefits:rules.addTitle")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>{t("seniorityBenefits:rules.name")}</Label>
            <Input required value={form.name} onChange={(e) => set("name", e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>{t("seniorityBenefits:rules.type")}</Label>
              <Select value={form.type} onValueChange={(v) => set("type", v as SeniorityBenefitType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="travel_subsidy">{t("seniorityBenefits:types.travel_subsidy")}</SelectItem>
                  <SelectItem value="retention_bonus">{t("seniorityBenefits:types.retention_bonus")}</SelectItem>
                  <SelectItem value="other">{t("seniorityBenefits:types.other")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className={`space-y-2 ${useTiers ? "hidden" : ""}`}>
              <Label>{t("seniorityBenefits:rules.amount")}</Label>
              <Input type="number" min={0} value={form.amount} onChange={(e) => set("amount", e.target.value)}
                placeholder={t("common:common.optional")} />
            </div>
          </div>
          <div className="space-y-2 rounded-md border bg-muted/30 p-3">
            <div className="flex items-center justify-between">
              <Label>{t("seniorityBenefits:rules.tiersTitle")}</Label>
              <Button type="button" size="sm" variant="outline" onClick={() => set("tiers", [...form.tiers, blankTier(String((Number(form.tiers.at(-1)?.years ?? 0)) + 1))])}>{t("seniorityBenefits:rules.addTier")}</Button>
            </div>
            <p className="text-xs text-muted-foreground">{t("seniorityBenefits:rules.tiersHint")}</p>
            {form.tiers.map((tier, i) => {
              const upd = (patch: Partial<TierRow>) => set("tiers", form.tiers.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <div key={i} className="space-y-1 rounded border bg-background p-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>{t("seniorityBenefits:rules.tierFull")}</span>
                    <Input className="w-16" type="number" min={0} step={1} value={tier.years} onChange={(e) => upd({ years: e.target.value })} />
                    <span>{t("seniorityBenefits:rules.tierYears")}</span>
                    <Input className="w-28" type="number" min={0} value={tier.amount} placeholder={t("seniorityBenefits:rules.tierTotal")} onChange={(e) => upd({ amount: e.target.value })} />
                    {tier.rawSplits ? <span className="text-xs text-muted-foreground">{t("seniorityBenefits:rules.splitMany", { count: tier.rawSplits.length })}</span> : (
                      <>
                        <Select value={tier.split} onValueChange={(v) => upd({ split: v as "one" | "two" })}>
                          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="one">{t("seniorityBenefits:rules.splitOne")}</SelectItem>
                            <SelectItem value="two">{t("seniorityBenefits:rules.splitTwo")}</SelectItem>
                          </SelectContent>
                        </Select>
                        {tier.split === "two" && (
                          <>
                            <Input className="w-16" type="number" min={1} max={99} value={tier.percent} onChange={(e) => upd({ percent: e.target.value })} />
                            <span>{t("seniorityBenefits:rules.splitPercentThen", { rest: Math.round((100 - Number(tier.percent || 0)) * 100) / 100 })}</span>
                            <Input className="w-16" type="number" min={1} max={120} value={tier.gap} onChange={(e) => upd({ gap: e.target.value })} />
                            <span>{t("seniorityBenefits:rules.splitMonths")}</span>
                          </>
                        )}
                      </>
                    )}
                    <Button type="button" size="sm" variant="ghost" onClick={() => set("tiers", form.tiers.filter((_, j) => j !== i))}>×</Button>
                  </div>
                  <Input value={tier.note} placeholder={t("seniorityBenefits:rules.tierNotePlaceholder")} onChange={(e) => upd({ note: e.target.value })} />
                </div>
              );
            })}
            <Textarea rows={2} placeholder={t("seniorityBenefits:rules.tiersPaste")} value="" onChange={() => undefined} onPaste={(e) => { e.preventDefault(); pasteTiers(e.clipboardData.getData("text")); }} />
            {useTiers && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>{t("seniorityBenefits:rules.tiersAfter")}</span>
                <Select value={form.tierRepeat} onValueChange={(v) => set("tierRepeat", v as "none" | "every")}>
                  <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("seniorityBenefits:rules.tiersNoMore")}</SelectItem>
                    <SelectItem value="every">{t("seniorityBenefits:rules.tiersEvery")}</SelectItem>
                  </SelectContent>
                </Select>
                {form.tierRepeat === "every" && (
                  <>
                    <Input className="w-16" type="number" min={1} step={1} value={form.tierRepeatEveryYears} onChange={(e) => set("tierRepeatEveryYears", e.target.value)} />
                    <span>{t("seniorityBenefits:rules.tiersYearUnit")}</span>
                    <Input className="w-32" type="number" min={0} value={form.tierRepeatAmount} placeholder={t("seniorityBenefits:rules.tiersSameAsLast")} onChange={(e) => set("tierRepeatAmount", e.target.value)} />
                  </>
                )}
              </div>
            )}
          </div>
          <div className={`grid grid-cols-2 gap-4 ${useTiers ? "hidden" : ""}`}>
            <div className="space-y-2">
              <Label>{t("seniorityBenefits:rules.startYears")}</Label>
              <Input type="number" min={0} step={1} required={!useTiers} value={form.startYears}
                onChange={(e) => set("startYears", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>{t("seniorityBenefits:rules.repeatEveryYears")}</Label>
              <Input type="number" min={1} step={1} value={form.repeatEveryYears}
                onChange={(e) => set("repeatEveryYears", e.target.value)}
                placeholder={t("seniorityBenefits:rules.repeatPlaceholder")} />
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">{t("seniorityBenefits:rules.scheduleHint")}</p>
          <div className="space-y-2">
            <Label>{t("seniorityBenefits:rules.remindDaysBefore")}</Label>
            <Input type="number" min={0} max={365} step={1} required value={form.remindDaysBefore}
              onChange={(e) => set("remindDaysBefore", e.target.value)} />
          </div>
          <div className="space-y-3 rounded-md border p-3">
            <div className="flex items-center justify-between">
              <Label>{t("seniorityBenefits:rules.notifyHr")}</Label>
              <Switch checked={form.notifyHr} onCheckedChange={(v) => set("notifyHr", v)} />
            </div>
            <div className="flex items-center justify-between">
              <Label>{t("seniorityBenefits:rules.active")}</Label>
              <Switch checked={form.active} onCheckedChange={(v) => set("active", v)} />
            </div>
          </div>
          <div className="space-y-2">
            <Label>{t("common:table.note")}</Label>
            <Textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
            <Button type="submit" disabled={saving}>{t("common:actions.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default RuleDialog;
