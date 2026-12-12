import i18n from "@/i18n/config";
const API_BASE_URL = "/api";
const TOKEN_KEY = "hrms_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// 打卡用的「裝置識別碼」：每個瀏覽器產生一組隨機碼存在 localStorage，伺服器只存雜湊，
// 用來把打卡綁定在登記過的瀏覽器上（網頁拿不到硬體 MAC 位址，這是瀏覽器層級的綁定）
const DEVICE_KEY = "hrms_device_id";

export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return "";
  }
}

// 管理端的「我的入口」頁面：請後端只回傳自己的資料
const isSelfView = () => window.location.pathname === "/my-portal";

const needsDeviceId = (path: string) => path === "/attendance/punch" || path.startsWith("/attendance/punch/status");

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  // FormData（檔案上傳）不能手動設定 Content-Type，瀏覽器要自己帶正確的
  // multipart boundary，設了反而會讓後端解析失敗
  const isFormData = options.body instanceof FormData;

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(needsDeviceId(path) ? { "X-Device-Id": getDeviceId() } : {}),
      ...(isSelfView() ? { "X-Self-View": "1" } : {}),
      "X-Lang": i18n.resolvedLanguage || "zh-TW",
      ...options.headers,
    },
  });

  // 登入本身失敗（帳號或密碼錯誤）不算「登入已過期」，讓下方一般錯誤處理
  // 把後端實際的錯誤訊息（如「帳號或密碼錯誤」）顯示出來，不要覆蓋掉
  if (response.status === 401 && path !== "/auth/login") {
    clearToken();
    if (window.location.pathname !== "/login") {
      window.location.href = "/login";
    }
    throw new ApiError(401, i18n.t("toast:sessionExpired"));
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    throw new ApiError(response.status, formatApiErrorMessage(errorBody, response.status), (errorBody as { code?: string } | null)?.code);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}

// 後端幾乎每個錯誤都會回 { error, detail }，detail 是實際的底層錯誤訊息
// （如 SMTP 認證失敗的原因、SQL 錯誤等），對排查問題很關鍵，不能只顯示
// 前面那句通用的中文訊息就把它丟掉
function formatApiErrorMessage(errorBody: { error?: string; detail?: string } | null, status: number): string {
  const base = errorBody?.error || `HTTP error! status: ${status}`;
  if (errorBody?.detail) {
    return `${base}：${errorBody.detail}`;
  }
  return base;
}

// 下載二進位檔案（如請假附件）用，apiFetch 的 response.json() 不適用
export async function apiFetchBlob(path: string, options: RequestInit = {}): Promise<Blob> {
  const token = getToken();
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), "X-Lang": i18n.resolvedLanguage || "zh-TW" },
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    throw new ApiError(response.status, formatApiErrorMessage(errorBody, response.status));
  }

  return response.blob();
}
