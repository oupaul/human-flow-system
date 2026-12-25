import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { attendanceConfirmApi } from "@/services/attendanceConfirmApi";
import { ExplanationOption } from "@/types/attendanceConfirm";

type Names = { labelZh: string; labelEn: string; labelJa: string };
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
const blank = { labelZh: "", labelEn: "", labelJa: "", requireReason: true, appliesLate: true, appliesEarly: true, appliesMissing: true };

// 異常說明選項管理（人資、管理員）：名稱（中文必填、英日選填）、是否必須填寫說明、適用的異常、啟用、順序。只能停用不能刪除（歷史說明還要顯示名稱）
const ExplanationOptionsDialog = ({ open, onOpenChange, options, onChanged }: { open: boolean; onOpenChange: (open: boolean) => void; options: ExplanationOption[]; onChanged: () => void }) => {
  const { t } = useTranslation(["reports", "common"]);
  const [names, setNames] = useState<Record<number, Names>>({});
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setNames(Object.fromEntries(options.map((o) => [o.id, { labelZh: o.labelZh, labelEn: o.labelEn, labelJa: o.labelJa }]))); }, [options]);

  const run = async (action: () => Promise<unknown>, success?: string) => {
    try { setBusy(true); await action(); if (success) toast.success(success); onChanged(); }
    catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); onChanged(); }   // 被後端擋下的變更要把畫面恢復成實際狀態
    finally { setBusy(false); }
  };
  const move = (index: number, delta: number) => {
    const ids = options.map((o) => o.id);
    const j = index + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    run(() => attendanceConfirmApi.reorderOptions(ids));
  };
  const dirty = (o: ExplanationOption) => { const n = names[o.id]; return !!n && (n.labelZh !== o.labelZh || n.labelEn !== o.labelEn || n.labelJa !== o.labelJa); };
  const toggle = (o: ExplanationOption, patch: Partial<ExplanationOption>) => run(() => attendanceConfirmApi.updateOption(o.id, patch));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] w-[96vw] max-w-6xl">
        <DialogHeader>
          <DialogTitle>{t("reports:attendanceConfirm.options.title")}</DialogTitle>
          <DialogDescription>{t("reports:attendanceConfirm.options.hint")}</DialogDescription>
        </DialogHeader>
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-20 px-2 py-2">{t("reports:attendanceConfirm.options.order")}</th>
                <th className="px-2 py-2">{t("reports:attendanceConfirm.options.nameZh")}</th><th className="px-2 py-2">{t("reports:attendanceConfirm.options.nameEn")}</th><th className="px-2 py-2">{t("reports:attendanceConfirm.options.nameJa")}</th>
                <th className="px-2 py-2 text-center">{t("reports:attendanceConfirm.options.requireReason")}</th>
                <th className="px-2 py-2 text-center">{t("reports:attendanceConfirm.options.applies")}</th>
                <th className="px-2 py-2 text-center">{t("reports:attendanceConfirm.options.active")}</th>
                <th className="w-16 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {options.map((o, i) => (
                <tr key={o.id} className={`border-t ${o.active ? "" : "bg-muted/40 text-muted-foreground"}`}>
                  <td className="px-2 py-1">
                    <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy || i === 0} aria-label={t("reports:attendanceConfirm.options.up")} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy || i === options.length - 1} aria-label={t("reports:attendanceConfirm.options.down")} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                  </td>
                  {(["labelZh", "labelEn", "labelJa"] as const).map((k) => (
                    <td key={k} className="px-2 py-1"><Input className="h-8" maxLength={30} value={names[o.id]?.[k] ?? ""} onChange={(e) => setNames({ ...names, [o.id]: { ...names[o.id], [k]: e.target.value } })} /></td>
                  ))}
                  <td className="px-2 py-1 text-center"><Switch checked={o.requireReason} disabled={busy} onCheckedChange={(v) => toggle(o, { requireReason: v })} /></td>
                  <td className="px-2 py-1">
                    <div className="flex justify-center gap-3 text-xs">
                      {([["appliesLate", "late"], ["appliesEarly", "early"], ["appliesMissing", "missing"]] as const).map(([field, kind]) => (
                        <label key={field} className="flex items-center gap-1"><Checkbox checked={o[field]} disabled={busy} onCheckedChange={(v) => toggle(o, { [field]: v === true })} />{t(`reports:attendanceConfirm.options.kind.${kind}`)}</label>
                      ))}
                    </div>
                  </td>
                  <td className="px-2 py-1 text-center"><Switch checked={o.active} disabled={busy} onCheckedChange={(v) => toggle(o, { active: v })} /></td>
                  <td className="px-2 py-1 text-right">{dirty(o) && <Button size="sm" disabled={busy || !names[o.id]?.labelZh.trim()} onClick={() => run(() => attendanceConfirmApi.updateOption(o.id, names[o.id]), t("common:common.saveSuccess"))}>{t("common:actions.save")}</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-2 rounded-md border bg-muted/30 p-3">
          <p className="text-sm font-medium">{t("reports:attendanceConfirm.options.add")}</p>
          <div className="flex flex-wrap items-end gap-2">
            <Input className="w-44" maxLength={30} placeholder={t("reports:attendanceConfirm.options.nameZh")} value={form.labelZh} onChange={(e) => setForm({ ...form, labelZh: e.target.value })} />
            <Input className="w-44" maxLength={30} placeholder={t("reports:attendanceConfirm.options.nameEn")} value={form.labelEn} onChange={(e) => setForm({ ...form, labelEn: e.target.value })} />
            <Input className="w-44" maxLength={30} placeholder={t("reports:attendanceConfirm.options.nameJa")} value={form.labelJa} onChange={(e) => setForm({ ...form, labelJa: e.target.value })} />
            <label className="flex items-center gap-2 text-sm"><Switch checked={form.requireReason} onCheckedChange={(v) => setForm({ ...form, requireReason: v })} />{t("reports:attendanceConfirm.options.requireReason")}</label>
            {([["appliesLate", "late"], ["appliesEarly", "early"], ["appliesMissing", "missing"]] as const).map(([field, kind]) => (
              <label key={field} className="flex items-center gap-1 text-sm"><Checkbox checked={form[field]} onCheckedChange={(v) => setForm({ ...form, [field]: v === true })} />{t(`reports:attendanceConfirm.options.kind.${kind}`)}</label>
            ))}
            <Button disabled={busy || !form.labelZh.trim()} onClick={() => run(async () => { await attendanceConfirmApi.createOption(form); setForm(blank); }, t("common:common.saveSuccess"))}><Plus className="mr-1 h-4 w-4" />{t("common:actions.add")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ExplanationOptionsDialog;
