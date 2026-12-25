import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { attendanceConfirmApi } from "@/services/attendanceConfirmApi";
import { AbnormalKind, ExplanationOption } from "@/types/attendanceConfirm";

const APPLIES: Record<AbnormalKind, "appliesLate" | "appliesEarly" | "appliesMissing"> = { late: "appliesLate", early: "appliesEarly", missing: "appliesMissing", needLeave: "appliesLate" };

// 異常說明的選項：員工用它做下拉選單，人資用它顯示歷史說明的名稱（停用的選項仍找得到名稱）
export function useExplanationOptions() {
  const { t, i18n } = useTranslation("reports");
  const [options, setOptions] = useState<ExplanationOption[]>([]);
  const reload = useCallback(async () => { try { setOptions(await attendanceConfirmApi.options()); } catch { /* 讀不到就用空清單，畫面會退回顯示代號 */ } }, []);
  useEffect(() => { reload(); }, [reload]);

  const byCode = useMemo(() => new Map(options.map((o) => [o.code, o])), [options]);
  // 依介面語言取名稱：英文、日文沒填就用中文
  const labelOfOption = useCallback((o: ExplanationOption) => {
    const lng = (i18n.resolvedLanguage ?? "zh-TW").toLowerCase();
    return (lng.startsWith("en") ? o.labelEn : lng.startsWith("ja") ? o.labelJa : "") || o.labelZh;
  }, [i18n.resolvedLanguage]);
  const labelOf = useCallback((code: string) => {
    if (code === "hr") return t("attendanceConfirm.category.hr");
    const o = byCode.get(code);
    return o ? labelOfOption(o) : code;
  }, [byCode, labelOfOption, t]);
  // 這一天的異常（kinds）可以選哪些選項：啟用、且適用於其中至少一種異常
  const choicesFor = useCallback((kinds: AbnormalKind[]) => options.filter((o) => o.active && (kinds.length === 0 || kinds.some((k) => o[APPLIES[k]]))), [options]);
  return { options, reload, byCode, labelOf, labelOfOption, choicesFor };
}
