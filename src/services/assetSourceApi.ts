import { apiFetch } from "@/lib/apiClient";

export interface AssetSettings { mode: "none" | "http"; baseUrl: string; hasKey: boolean; enabled: boolean }
export interface AssetItem { partNumber: string; partName: string; specification: string | null; unit: string | null; quantity: number; outDate: string | null; dueDate: string | null; overdue: boolean }
export interface AssetHoldings { enabled: boolean; items?: AssetItem[]; count?: number; overdueCount?: number; baseUrl?: string; error?: string }

export const assetSourceApi = {
  settings(): Promise<AssetSettings> { return apiFetch<AssetSettings>("/asset-source/settings"); },
  save(data: { mode: string; baseUrl: string; apiKey: string }): Promise<AssetSettings> { return apiFetch("/asset-source/settings", { method: "PUT", body: JSON.stringify(data) }); },
  test(): Promise<{ service: string; version: string }> { return apiFetch("/asset-source/test", { method: "POST" }); },
  status(): Promise<{ enabled: boolean; baseUrl: string }> { return apiFetch("/asset-source/status"); },
  holdings(employeeId: string): Promise<AssetHoldings> { return apiFetch(`/asset-source/holdings?employeeId=${encodeURIComponent(employeeId)}`); },
};
