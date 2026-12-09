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
  tiers: [] as { years: string; amount: string }[],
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
            tiers: (rule.tiers ?? []).map((x) => ({ years: String(x.years), amount: String(x.amount) })),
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
  // 從 Excel 貼上兩欄（年資、金額），一次填入階梯；非數字的行（例如標題「滿一年」）會把中文數字與符號去掉後再判斷
  const pasteTiers = (text: string) => {
    const zh: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    const parsed = text.split(/\r?\n/).map((line) => {
      const [a, b] = line.split(/\t|,|，/).map((s) => s.trim());
      if (!a || !b) return null;
      const years = /\d+/.test(a) ? Number(a.match(/\d+/)![0]) : zh[a.replace(/[^一二三四五六七八九十]/g, "")];
      const amount = Number(b.replace(/[^\d.]/g, ""));
      return Number.isInteger(years) && years >= 0 && Number.isFinite(amount) && b.replace(/[^\d.]/g, "") !== "" ? { years: String(years), amount: String(amount) } : null;
    }).filter((x): x is { years: string; amount: string } => x !== null);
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
        tiers: useTiers ? form.tiers.map((x) => ({ years: Number(x.years), amount: Number(x.amount) })) : [],
        tierRepeatEveryYears: useTiers && form.tierRepeat === "every" ? Number(form.tierRepeatEveryYears) : null,
        tierRepeatAmount: useTiers && form.tierRepeat === "every" && form.tierRepeatAmount !== "" ? Number(form.tierRepeatAmount) : null,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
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
              <Button type="button" size="sm" variant="outline" onClick={() => set("tiers", [...form.tiers, { years: String((Number(form.tiers.at(-1)?.years ?? 0)) + 1), amount: "" }])}>{t("seniorityBenefits:rules.addTier")}</Button>
            </div>
            <p className="text-xs text-muted-foreground">{t("seniorityBenefits:rules.tiersHint")}</p>
            {form.tiers.map((tier, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span>{t("seniorityBenefits:rules.tierFull")}</span>
                <Input className="w-20" type="number" min={0} step={1} value={tier.years} onChange={(e) => set("tiers", form.tiers.map((x, j) => (j === i ? { ...x, years: e.target.value } : x)))} />
                <span>{t("seniorityBenefits:rules.tierYears")}</span>
                <Input className="w-32" type="number" min={0} value={tier.amount} placeholder={t("seniorityBenefits:rules.amount")} onChange={(e) => set("tiers", form.tiers.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                <Button type="button" size="sm" variant="ghost" onClick={() => set("tiers", form.tiers.filter((_, j) => j !== i))}>×</Button>
              </div>
            ))}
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
