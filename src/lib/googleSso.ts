// Google 單一登入（Sign in with Google）：載入 Google 官方的登入元件，使用者登入後拿到 Google 簽發的 id_token，
// 交給後端驗證（簽章、網域、信箱已驗證、nonce 都在後端檢查）。整個流程沒有任何 client secret。

interface GoogleCredentialResponse { credential?: string }
interface GoogleIdApi {
  initialize(config: { client_id: string; callback: (response: GoogleCredentialResponse) => void; nonce?: string; auto_select?: boolean }): void;
  renderButton(parent: HTMLElement, options: { theme?: string; size?: string; text?: string; shape?: string; width?: number; locale?: string }): void;
}
declare global {
  interface Window { google?: { accounts?: { id?: GoogleIdApi } } }
}

export class GoogleSsoError extends Error {
  code: string;
  constructor(code: string, message?: string) { super(message ?? code); this.code = code; }
}

const SCRIPT_SRC = "https://accounts.google.com/gsi/client";
let scriptPromise: Promise<GoogleIdApi> | null = null;

// 載入 Google 的登入元件；公司網路擋住 Google 或載入失敗時丟出 google_unreachable
export function loadGoogleIdentity(): Promise<GoogleIdApi> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (!scriptPromise) {
    scriptPromise = new Promise<GoogleIdApi>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new GoogleSsoError("google_unreachable")));
      script.onerror = () => { scriptPromise = null; reject(new GoogleSsoError("google_unreachable")); };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export function randomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// 在指定的容器畫出 Google 登入按鈕；登入成功時以 id_token 呼叫 onCredential
export async function renderGoogleButton(parent: HTMLElement, clientId: string, nonce: string, onCredential: (idToken: string) => void, locale?: string): Promise<void> {
  const api = await loadGoogleIdentity();
  api.initialize({ client_id: clientId, nonce, auto_select: false, callback: (response) => { if (response.credential) onCredential(response.credential); } });
  parent.innerHTML = "";
  api.renderButton(parent, { theme: "outline", size: "large", text: "signin_with", shape: "rectangular", width: Math.max(200, Math.min(400, parent.clientWidth || 300)), locale });
}
