import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiFetch } from "@/lib/apiClient";

interface Person {
  userId: number; username: string; role: string | null; via: "password" | "sso" | null; ip: string | null;
  name: string | null; employeeId: string | null; department: string | null;
  firstSeenAt: string; lastSeenAt: string; online: boolean;
}
interface Activity { date: string; isToday: boolean; onlineWindowMinutes: number; retentionDays: number; online: number; total: number; people: Person[] }

const today = () => new Date().toLocaleDateString("sv-SE");
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString("sv-SE");

// 今日使用者：誰今天用過系統、現在還在不在線上（最近 5 分鐘內有動作）。只有 admin 看得到；只記誰、何時、哪個 IP，不記看了什麼
const OnlineUsers = () => {
  const { t } = useTranslation(["audit", "common"]);
  const [date, setDate] = useState(today());
  const [query, setQuery] = useState("");
  const [data, setData] = useState<Activity | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      setData(await apiFetch<Activity>(`/settings/online-users?date=${date}`));
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined });
    } finally { setLoading(false); }
  }, [date, t]);
  useEffect(() => { load(); }, [load]);
  // 看今天時每分鐘自動更新
  useEffect(() => {
    if (date !== today()) return;
    const timer = setInterval(() => load(true), 60 * 1000);
    return () => clearInterval(timer);
  }, [date, load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.people ?? []).filter((p) => !q || `${p.name ?? ""}${p.username}${p.employeeId ?? ""}${p.department ?? ""}${p.ip ?? ""}`.toLowerCase().includes(q));
  }, [data, query]);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("audit:online.title")}</h1>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardDescription>{data?.isToday === false ? t("audit:online.onlineNotToday") : t("audit:online.onlineNow", { minutes: data?.onlineWindowMinutes ?? 5 })}</CardDescription></CardHeader>
          <CardContent><p className="text-3xl font-bold tabular-nums">{data?.isToday === false ? "—" : data?.online ?? 0}</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>{t("audit:online.usedOnDay", { date: data?.date ?? date })}</CardDescription></CardHeader>
          <CardContent><p className="text-3xl font-bold tabular-nums">{data?.total ?? 0}</p></CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("audit:online.listTitle")}</CardTitle>
          <CardDescription>{t("audit:online.hint", { days: data?.retentionDays ?? 90 })}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">{t("audit:online.date")}</p>
              <Input type="date" className="w-44" value={date} min={daysAgo(data?.retentionDays ?? 90)} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} />
            </div>
            <Input className="w-64" placeholder={t("audit:online.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
            <Button variant="outline" onClick={() => load()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4" />{t("audit:online.refresh")}</Button>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("audit:online.status")}</TableHead>
                <TableHead>{t("audit:online.user")}</TableHead>
                <TableHead>{t("common:table.department")}</TableHead>
                <TableHead>{t("audit:online.role")}</TableHead>
                <TableHead>{t("audit:online.firstSeen")}</TableHead>
                <TableHead>{t("audit:online.lastSeen")}</TableHead>
                <TableHead>{t("audit:online.via")}</TableHead>
                <TableHead>IP</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length === 0 && <TableRow><TableCell colSpan={8} className="h-20 text-center text-muted-foreground">{t("audit:online.empty")}</TableCell></TableRow>}
              {shown.map((p) => (
                <TableRow key={p.userId}>
                  <TableCell>{p.online ? <Badge className="bg-green-600 hover:bg-green-600">{t("audit:online.statusOnline")}</Badge> : <Badge variant="outline">{t("audit:online.statusOffline")}</Badge>}</TableCell>
                  <TableCell className="font-medium">{p.name ?? p.username}{p.name && <span className="ml-1 text-xs text-muted-foreground">{p.username}</span>}</TableCell>
                  <TableCell>{p.department ?? ""}</TableCell>
                  <TableCell>{p.role ? t(`common:role.${p.role}`) : ""}</TableCell>
                  <TableCell className="tabular-nums">{p.firstSeenAt}</TableCell>
                  <TableCell className="tabular-nums">{p.lastSeenAt}</TableCell>
                  <TableCell>{p.via === "sso" ? t("audit:online.viaSso") : t("audit:online.viaPassword")}</TableCell>
                  <TableCell className="font-mono text-xs">{p.ip}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default OnlineUsers;
