import { useTranslation } from "react-i18next";
import { AuditChange } from "@/types/auditLog";

// 一筆操作紀錄的「欄位：修改前 → 修改後」。沒有翻譯的欄位名稱直接顯示原始名稱
const ChangeList = ({ changes }: { changes: AuditChange[] }) => {
  const { t } = useTranslation("audit");
  const empty = <span className="text-muted-foreground">{t("changes.empty")}</span>;
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="text-left text-muted-foreground">
          <th className="w-48 py-1 font-medium">{t("changes.field")}</th>
          <th className="py-1 font-medium">{t("changes.before")}</th>
          <th className="py-1 font-medium">{t("changes.after")}</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.field} className="border-t align-top">
            <td className="py-1 pr-3">{t(`fields.${c.field}`, { defaultValue: c.field })}</td>
            {c.secret ? (
              <td className="py-1 text-muted-foreground" colSpan={2}>{t("changes.secret")}</td>
            ) : (
              <>
                <td className="break-all py-1 pr-3">{c.before ?? empty}</td>
                <td className="break-all py-1">{c.after ?? empty}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

export default ChangeList;
