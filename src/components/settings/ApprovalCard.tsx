import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch } from "@/lib/apiClient";

interface Candidate { employeeId: string; name: string; department: string | null; role: string }
interface ApprovalSettings {
  generalManagerEmployeeId: string | null;
  storedEmployeeId: string | null;
  deputyEmployeeId: string | null;
  deputyFrom: string | null;
  deputyTo: string | null;
  deputyActive: boolean;
  reminderDays: number;
  candidates: Candidate[];
}

const NONE = "none";

// 簽核設定：指定最終簽核者。管理員與主管的申請由最終簽核者審核
const ApprovalCard = () => {
  const { t } = useTranslation(["settings", "common"]);
  const [data, setData] = useState<ApprovalSettings | null>(null);
  const [selected, setSelected] = useState(NONE);
  const [deputy, setDeputy] = useState(NONE);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [days, setDays] = useState("3");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const next = await apiFetch<ApprovalSettings>("/settings/approval");
      setData(next);
      setSelected(next.generalManagerEmployeeId ?? NONE);
      setDeputy(next.deputyEmployeeId ?? NONE);
      setFrom(next.deputyFrom ?? "");
      setTo(next.deputyTo ?? "");
      setDays(String(next.reminderDays));
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined });
    }
  };

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    try {
      setBusy(true);
      const hasDeputy = selected !== NONE && deputy !== NONE && deputy !== selected;
      await apiFetch("/settings/approval", {
        method: "PUT",
        body: JSON.stringify({
          generalManagerEmployeeId: selected === NONE ? null : selected,
          deputyEmployeeId: hasDeputy ? deputy : null,
          deputyFrom: hasDeputy ? from || null : null,
          deputyTo: hasDeputy ? to || null : null,
          reminderDays: Number(days),
        }),
      });
      toast.success(t("settings:approval.saved"));
      await load();
    } catch (error) {
      toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  // 之前設定的人已離職、停用或失去管理端角色
  const stale = !!data?.storedEmployeeId && !data.generalManagerEmployeeId;

  const picker = (value: string, onChange: (v: string) => void, exclude?: string) => (
    <Select value={value} onValueChange={onChange} disabled={!data}>
      <SelectTrigger className="w-80"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{t("settings:approval.none")}</SelectItem>
        {data?.candidates.filter((c) => c.employeeId !== exclude).map((c) => (
          <SelectItem key={c.employeeId} value={c.employeeId}>
            {c.name}（{c.employeeId}）· {t(`common:role.${c.role}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings:approval.title")}</CardTitle>
        <CardDescription>{t("settings:approval.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-2">
          <Label>{t("settings:approval.generalManager")}</Label>
          {picker(selected, setSelected)}
        </div>
        {data && !data.generalManagerEmployeeId && (
          <p className="text-sm text-amber-700">{stale ? t("settings:approval.stale") : t("settings:approval.notSet")}</p>
        )}
        {selected !== NONE && (
          <div className="space-y-3 rounded-md border p-3">
            <div className="space-y-2">
              <Label>{t("settings:approval.deputy")}</Label>
              {picker(deputy, setDeputy, selected)}
              <p className="text-xs text-muted-foreground">{t("settings:approval.deputyHint")}</p>
            </div>
            {deputy !== NONE && (
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor="deputyFrom">{t("settings:approval.deputyFrom")}</Label>
                  <Input id="deputyFrom" type="date" className="w-44" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="deputyTo">{t("settings:approval.deputyTo")}</Label>
                  <Input id="deputyTo" type="date" className="w-44" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
              </div>
            )}
            {data?.deputyActive && <p className="text-sm text-green-700">{t("settings:approval.deputyActive")}</p>}
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="reminderDays">{t("settings:approval.reminderDays")}</Label>
          <Input id="reminderDays" type="number" min={0} max={30} className="w-28" value={days} onChange={(e) => setDays(e.target.value)} />
          <p className="text-xs text-muted-foreground">{t("settings:approval.reminderHint")}</p>
        </div>
        <Button onClick={save} disabled={busy || !data}>{t("common:actions.save")}</Button>
      </CardContent>
    </Card>
  );
};

export default ApprovalCard;
