import LeaveAmountInput from "@/components/LeaveAmountInput";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Inbox, Paperclip } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { approvalFlowApi } from "@/services/approvalFlowApi";
import { leaveApi } from "@/services/leaveApi";
import { PendingApproval } from "@/types/approvalFlow";

// 等我簽的單（多層簽核指定到我的）。任何角色都可能是簽核人；沒有待簽時不佔版面
const ApprovalInbox = () => {
  const { t } = useTranslation(["flows", "common"]);
  const [items, setItems] = useState<PendingApproval[]>([]);
  const [selected, setSelected] = useState<{ item: PendingApproval; action: "approve" | "reject" } | null>(null);
  const [note, setNote] = useState("");
  const [days, setDays] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await approvalFlowApi.pending());
    } catch (error) {
      console.error("Failed to load pending approvals:", error);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const open = (item: PendingApproval, action: "approve" | "reject") => {
    setSelected({ item, action });
    setNote("");
    setDays(item.days === null ? "" : String(item.days));
  };

  const isLast = !!selected && selected.item.stepNo === selected.item.total;
  const canAdjustDays = isLast && selected?.action === "approve" && selected.item.kind === "leave";
  const noteRequired = selected?.action === "reject" && (selected.item.kind === "correction" || selected.item.kind === "outing");

  const submit = async () => {
    if (!selected) return;
    try {
      setBusy(true);
      const result = await approvalFlowApi.decide(selected.item.kind, selected.item.id, selected.action, note, canAdjustDays ? Number(days) : undefined);
      toast.success(result.message);
      setSelected(null);
    } catch (error) {
      toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined, duration: 8000 });
    } finally {
      setBusy(false);
      await load();
    }
  };

  const viewAttachment = async (id: number) => {
    try {
      const url = URL.createObjectURL(await leaveApi.downloadLeaveAttachment(id));
      window.open(url, "_blank");
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined });
    }
  };

  if (items.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Inbox className="h-5 w-5" /> {t("flows:inbox.title", { count: items.length })}</CardTitle>
        <CardDescription>{t("flows:inbox.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.map((item) => (
          <div key={`${item.kind}-${item.id}`} className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-3">
            <div className="space-y-1 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{t(`flows:kind.${item.kind}`)}</Badge>
                <span className="font-medium">{item.name}（{item.employeeId}）</span>
                <span className="text-xs text-muted-foreground">{t("flows:inbox.step", { step: item.stepNo, total: item.total, flow: item.flowName })}</span>
              </div>
              <div>{item.summary}</div>
              {item.reason && <div className="text-muted-foreground">{item.reason}</div>}
              {item.previous.length > 0 && (
                <div className="text-xs text-muted-foreground">{t("flows:inbox.approvedBy")}{item.previous.map((p) => (p.note ? `${p.name}（${p.note}）` : p.name)).join("、")}</div>
              )}
              {item.hasAttachment && (
                <Button variant="link" className="h-auto p-0" onClick={() => viewAttachment(item.id)}><Paperclip className="mr-1 h-3 w-3" />{t("flows:inbox.attachment")}</Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => open(item, "approve")}>{t("common:actions.approve")}</Button>
              <Button size="sm" variant="outline" onClick={() => open(item, "reject")}>{t("common:actions.reject")}</Button>
            </div>
          </div>
        ))}
      </CardContent>
      <Dialog open={!!selected} onOpenChange={(v) => !v && setSelected(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{selected && t(selected.action === "approve" ? "common:actions.approve" : "common:actions.reject")}</DialogTitle>
            <DialogDescription>{selected && `${selected.item.name}\u3000${selected.item.summary}`}</DialogDescription>
          </DialogHeader>
          {canAdjustDays && (
            <div className="space-y-2">
              <Label htmlFor="approvedDays">{t("flows:inbox.approvedDays")}</Label>
              <LeaveAmountInput id="approvedDays" value={days} isHours={selected?.item.leaveTypeCode === "COMP"} onChange={(n) => setDays(String(n))} />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="approvalNote">{t("flows:inbox.note")}{noteRequired ? " *" : ""}</Label>
            <Textarea id="approvalNote" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelected(null)}>{t("common:actions.cancel")}</Button>
            <Button onClick={submit} disabled={busy || (noteRequired && !note.trim()) || (canAdjustDays && !(Number(days) > 0))}>{t("common:actions.submit")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default ApprovalInbox;
