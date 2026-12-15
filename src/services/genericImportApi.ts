import { apiFetch, apiFetchBlob } from "@/lib/apiClient";
import { DoorAlias } from "@/types/doorImport";
import { GenericImportResult, ImportBatch, ImportKind, ImportMapping, RevertResult } from "@/types/genericImport";

export const genericImportApi = {
  template(kind: ImportKind): Promise<Blob> { return apiFetchBlob(`/imports/${kind}/template`); },
  run(kind: ImportKind, file: File, o: { dryRun: boolean; mapping?: ImportMapping; aliases?: DoorAlias[]; balanceMode?: "apply" | "none"; createCourses?: boolean; sheetId?: number }): Promise<GenericImportResult> {
    const form = new FormData();
    form.append("file", file);
    form.append("dryRun", o.dryRun ? "1" : "0");
    if (o.mapping) form.append("mapping", JSON.stringify(o.mapping));
    if (o.aliases && o.aliases.length > 0) form.append("aliases", JSON.stringify(o.aliases));
    if (o.balanceMode) form.append("balanceMode", o.balanceMode);
    if (o.createCourses) form.append("createCourses", "1");
    if (o.sheetId) form.append("sheetId", String(o.sheetId));
    return apiFetch<GenericImportResult>(`/imports/${kind}`, { method: "POST", body: form });
  },
  batches(params: { kind?: string; limit?: number; offset?: number }): Promise<{ total: number; rows: ImportBatch[] }> {
    const q = new URLSearchParams();
    if (params.kind) q.set("kind", params.kind);
    q.set("limit", String(params.limit ?? 20));
    q.set("offset", String(params.offset ?? 0));
    return apiFetch(`/import-batches?${q}`);
  },
  batch(id: number): Promise<ImportBatch> { return apiFetch(`/import-batches/${id}`); },
  revert(id: number): Promise<RevertResult & { message: string }> { return apiFetch(`/import-batches/${id}/revert`, { method: "POST" }); },
};
