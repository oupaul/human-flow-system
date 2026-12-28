import { useEffect, useState } from "react";

// 是否「僅單一登入」（公開資訊，登入頁也要用）：開啟時一般帳號不用密碼，隱藏重設密碼、修改密碼等；管理員保留密碼登入
let cached: boolean | null = null;
const listeners = new Set<(v: boolean) => void>();

export async function reloadLoginMode(): Promise<void> {
  try { const r = await fetch("/api/auth/mode"); cached = !!(await r.json()).ssoOnly; } catch { cached = false; }
  listeners.forEach((l) => l(cached as boolean));
}

export function useLoginMode() {
  const [ssoOnly, setSsoOnly] = useState<boolean>(cached ?? false);
  const [ready, setReady] = useState(cached !== null);
  useEffect(() => {
    const listener = (v: boolean) => { setSsoOnly(v); setReady(true); };
    listeners.add(listener);
    if (cached === null) reloadLoginMode(); else listener(cached);
    return () => { listeners.delete(listener); };
  }, []);
  return { ssoOnly, ready };
}
