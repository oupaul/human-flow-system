import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// 異常說明的原因欄：必填時有紅色「必填」標籤、琥珀色邊框與「必填」提示字；按下儲存才檢查，漏填就變紅色邊框並在下方用文字說明原因（不只靠顏色）
const ReasonField = ({ id, value, onChange, required, error, className }: { id: string; value: string; onChange: (value: string) => void; required: boolean; error?: string; className?: string }) => {
  const { t } = useTranslation("reports");
  return (
    <>
      {required && <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-700">{t("attendanceConfirm.required")}</span>}
      <Input
        id={`reason-${id}`} className={cn(className, error ? "border-red-500 ring-1 ring-red-500" : required && !value.trim() && "border-amber-400")}
        value={value} aria-required={required} aria-invalid={!!error} aria-describedby={error ? `reason-${id}-error` : undefined}
        placeholder={t(required ? "attendanceConfirm.reasonRequired" : "attendanceConfirm.reasonOptional")} onChange={(e) => onChange(e.target.value)}
      />
      {error && <p id={`reason-${id}-error`} role="alert" className="w-full text-xs font-medium text-red-600">{error}</p>}
    </>
  );
};

export default ReasonField;
