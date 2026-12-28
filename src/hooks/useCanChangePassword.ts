import { useAuth } from "@/contexts/AuthContext";
import { getToken } from "@/lib/apiClient";
import { useLoginMode } from "@/hooks/useLoginMode";

// 這次是用什麼登入的：從登入 token 的 via 欄位讀（只用來決定畫面要不要顯示，真正的限制在後端）
function loginVia(): "password" | "sso" {
  try {
    const part = (getToken() ?? "").split(".")[1];
    if (!part) return "password";
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return JSON.parse(json).via === "sso" ? "sso" : "password";
  } catch { return "password"; }
}

// 要不要顯示「修改密碼」：用單一登入（Microsoft／Google）登入的人不需要密碼；
// 「僅單一登入」模式下，一般帳號不能改密碼，只有管理員（保留密碼登入當備援）可以
export function useCanChangePassword(): boolean {
  const { user } = useAuth();
  const { ssoOnly } = useLoginMode();
  if (loginVia() === "sso") return false;
  return !ssoOnly || user?.role === "admin";
}
