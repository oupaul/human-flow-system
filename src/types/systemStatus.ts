export type StatusLevel = "ok" | "warn" | "error" | "off";
export interface StatusItem {
  key: string;            // core.database、backup.last、notify.channel、job:<名稱>…
  group: "core" | "backup" | "notify" | "jobs" | "integrations" | "storage";
  status: StatusLevel;
  code: string;           // 畫面依 key＋code 翻譯說明
  params: Record<string, string | number | null | undefined>;
  label?: string;         // 背景工作才有（中文名稱）
  alert: boolean;
}
export interface SystemStatus { overall: "ok" | "warn" | "error"; checkedAt: string; startedAt: string; items: StatusItem[] }
export interface SystemStatusSummary { overall: "ok" | "warn" | "error"; checkedAt: string; errorCount: number; warnCount: number; problems: { key: string; status: StatusLevel; label: string | null }[] }
