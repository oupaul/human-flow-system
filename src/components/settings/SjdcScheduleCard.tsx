import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { scheduleApi } from "@/services/scheduleApi";
import { scheduleSyncApi, ScheduleSyncSettings } from "@/services/scheduleSyncApi";
import { ShiftType } from "@/types/schedule";

const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);
const OFF_KEYS = ["rest_day", "regular_off", "national_holiday"] as const;

// 班表同步到筋斗雲（管理員）：人資系統為主，發布時單向推送。班別名稱要和筋斗雲一致（沒有列出班別的 API，只能手動對照）
const SjdcScheduleCard = () => {
  const { t } = useTranslation(["settings", "schedule", "common"]);
  const [form, setForm] = useState<ScheduleSyncSettings | null>(null);
  const [shifts, setShifts] = useState<ShiftType[]>([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setForm(await scheduleSyncApi.settings()); setShifts((await scheduleApi.getShiftTypes()).filter((s) => s.active)); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { load(); }, [load]);
  if (!form) return null;

  const save = async () => {
    try { setBusy(true); await scheduleSyncApi.saveSettings(form); toast.success(t("common:common.saveSuccess")); await load(); }
    catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings:sjdcSchedule.title")}</CardTitle>
        <CardDescription>{t("settings:sjdcSchedule.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex items-center gap-3 text-sm"><Switch checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v, autoOnPublish: v ? form.autoOnPublish : false })} />{t("settings:sjdcSchedule.enabled")}</label>
        <label className="flex items-center gap-3 text-sm"><Switch checked={form.autoOnPublish} disabled={!form.enabled} onCheckedChange={(v) => setForm({ ...form, autoOnPublish: v })} />{t("settings:sjdcSchedule.autoOnPublish")}</label>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1"><Label>{t("settings:sjdcSchedule.defaultClass")}</Label><Input value={form.defaultClass} onChange={(e) => setForm({ ...form, defaultClass: e.target.value })} /></div>
          <div className="space-y-1"><Label>{t("settings:sjdcSchedule.groupName")}</Label><Input value={form.groupName} placeholder={t("settings:sjdcSchedule.groupNamePlaceholder")} onChange={(e) => setForm({ ...form, groupName: e.target.value })} /></div>
          <div className="space-y-1"><Label>{t("settings:sjdcSchedule.locName")}</Label><Input value={form.locName} placeholder={t("settings:sjdcSchedule.locNamePlaceholder")} onChange={(e) => setForm({ ...form, locName: e.target.value })} /></div>
          <div className="space-y-1"><Label>{t("settings:sjdcSchedule.quotaCap")}</Label><Input type="number" min={0} value={form.quotaCap} onChange={(e) => setForm({ ...form, quotaCap: Number(e.target.value) })} /></div>
        </div>
        {shifts.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("settings:sjdcSchedule.shiftMap")}</p>
            <div className="grid gap-2 md:grid-cols-2">
              {shifts.map((s) => (
                <div key={s.id} className="flex items-center gap-2 text-sm"><span className="w-40 shrink-0 truncate" title={`${s.name} ${s.startTime}~${s.endTime}`}>{s.label} {s.name}</span>
                  <Input placeholder={form.defaultClass} value={form.shiftMap[String(s.id)] ?? ""} onChange={(e) => setForm({ ...form, shiftMap: { ...form.shiftMap, [String(s.id)]: e.target.value } })} /></div>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("settings:sjdcSchedule.offNames")}</p>
          <div className="grid gap-2 md:grid-cols-3">
            {OFF_KEYS.map((k) => <div key={k} className="space-y-1"><Label className="text-xs">{t(`schedule:off.${k}`)}</Label><Input value={form.offNames[k] ?? ""} onChange={(e) => setForm({ ...form, offNames: { ...form.offNames, [k]: e.target.value } })} /></div>)}
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("settings:sjdcSchedule.offAliases")}</p>
          <div className="grid gap-2 md:grid-cols-3">
            {OFF_KEYS.map((k) => <div key={k} className="space-y-1"><Label className="text-xs">{t(`schedule:off.${k}`)}</Label><Input value={(form.offAliases[k] ?? []).join("、")} onChange={(e) => setForm({ ...form, offAliases: { ...form.offAliases, [k]: e.target.value.split(/[、,，]/).map((x) => x.trim()).filter(Boolean) } })} /></div>)}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t("settings:sjdcSchedule.limits")}</p>
        <Button disabled={busy} onClick={save}>{t("settings:actions.saveSettings")}</Button>
      </CardContent>
    </Card>
  );
};

export default SjdcScheduleCard;
