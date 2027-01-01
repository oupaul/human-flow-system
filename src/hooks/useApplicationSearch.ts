import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/apiClient";

export interface ApplicationFilters {
  status: "pending" | "approved" | "rejected" | "cancelled" | "all";
  q: string;
  department: string;
  leaveTypeId: string;
  from: string; // 空白＝預設
  to: string;
  page: number;
}

export const PAGE_SIZE = 50;
export const defaultFilters = (): ApplicationFilters => ({ status: "pending", q: "", department: "", leaveTypeId: "", from: "", to: "", page: 1 });

const taipeiToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
const monthsAgo = (n: number) => {
  const d = new Date(`${taipeiToday()}T00:00:00`);
  d.setMonth(d.getMonth() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// 沒指定日期時：待審不限日期（舊的待審不能被藏起來）；其他狀態只看最近 3 個月
export const effectiveFrom = (f: ApplicationFilters) => f.from || (f.status === "pending" ? "" : monthsAgo(3));

export const buildQuery = (f: ApplicationFilters, extra: Record<string, string> = {}) => {
  const p = new URLSearchParams();
  if (f.status !== "all") p.set("status", f.status);
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.department) p.set("department", f.department);
  if (f.leaveTypeId) p.set("leaveTypeId", f.leaveTypeId);
  const from = effectiveFrom(f);
  if (from) p.set("from", from);
  if (f.to) p.set("to", f.to);
  p.set("page", String(f.page));
  p.set("pageSize", String(PAGE_SIZE));
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
};

// 管理端申請列表：依篩選條件向後端查詢並分頁；version 變動（核准、新增後）就重新查詢
export function useApplicationSearch<T>(path: "/leave-applications/search" | "/overtime-applications/search", filters: ApplicationFilters, version: number) {
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const query = buildQuery(filters);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      setLoading(true);
      const data = await apiFetch<{ rows: T[]; total: number }>(`${path}?${query}`);
      if (mine !== seq.current) return; // 條件又變了，丟掉舊的回應
      setRows(data.rows); setTotal(data.total);
    } catch (error) {
      if (mine === seq.current) { setRows([]); setTotal(0); toast.error(error instanceof Error ? error.message : String(error)); }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [path, query]);
  useEffect(() => { load(); }, [load, version]);

  return { rows, total, loading, reload: load };
}
