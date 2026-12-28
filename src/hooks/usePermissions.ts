import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { apiFetch } from "@/lib/apiClient";

// 目前登入者被管理員在「權限對照表」收回的功能（群組.key，例如 people.employeesEdit）；只有人資與主管會有。
// 前端用它隱藏選單與按鈕，真正擋下的是後端（回 403 PERMISSION_REVOKED），所以這裡讀不到時就當作沒有收回
let current = new Set<string>();
let loadedFor: string | null = null;
const listeners = new Set<(s: Set<string>) => void>();
const publish = (s: Set<string>) => { current = s; listeners.forEach((l) => l(s)); };

export async function reloadPermissions(): Promise<void> {
  try { publish(new Set((await apiFetch<{ revoked: string[] }>("/permissions/me")).revoked)); } catch { publish(new Set()); }
}

export function usePermissions() {
  const { user } = useAuth();
  const [revoked, setRevoked] = useState<Set<string>>(current);
  useEffect(() => {
    listeners.add(setRevoked);
    return () => { listeners.delete(setRevoked); };
  }, []);
  const key = user ? `${user.id ?? user.username}|${user.role}` : null;
  useEffect(() => {
    if (!key) { loadedFor = null; publish(new Set()); return; }
    if (user && (user.role === "hr" || user.role === "manager") && loadedFor !== key) { loadedFor = key; reloadPermissions(); }
  }, [key, user]);
  return { revoked, can: (item: string) => !revoked.has(item) };
}
