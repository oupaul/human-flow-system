import { apiFetch, apiFetchBlob } from "@/lib/apiClient";
import { DoorAlias, DoorAliasRow, DoorImportResult, DoorMapping, DoorRules } from "@/types/doorImport";

export interface DoorImportOptions { dryRun: boolean; mapping?: DoorMapping; rules?: Partial<DoorRules>; aliases?: DoorAlias[]; switchSource?: boolean }

export const doorImportApi = {
  template(): Promise<Blob> { return apiFetchBlob("/attendance/door-import/template"); },
  run(file: File, options: DoorImportOptions): Promise<DoorImportResult> {
    const form = new FormData();
    form.append("file", file);
    form.append("dryRun", options.dryRun ? "1" : "0");
    if (options.mapping) form.append("mapping", JSON.stringify(options.mapping));
    if (options.rules) form.append("rules", JSON.stringify(options.rules));
    if (options.aliases && options.aliases.length > 0) form.append("aliases", JSON.stringify(options.aliases));
    if (options.switchSource) form.append("switchSource", "1");
    return apiFetch<DoorImportResult>("/attendance/door-import", { method: "POST", body: form });
  },
  aliases(): Promise<DoorAliasRow[]> { return apiFetch("/attendance/door-import/aliases"); },
  deleteAlias(id: number): Promise<{ message: string }> { return apiFetch(`/attendance/door-import/aliases/${id}`, { method: "DELETE" }); },
};
