import { ReactNode } from "react";
import { useTranslation } from "react-i18next";

// 明細裡可以點的日期：有 to 就開新分頁；有 onClick 就在原頁處理（例如開啟請假紀錄視窗）
const DayLink = ({ to, onClick, children }: { to?: string; onClick?: () => void; children: ReactNode }) => {
  const { t } = useTranslation("payroll");
  const cls = "text-primary underline underline-offset-2 hover:text-primary/80";
  if (to) return <a href={to} target="_blank" rel="noopener noreferrer" title={t("hover.dayLinkTitle")} className={cls}>{children}</a>;
  return <button type="button" onClick={onClick} title={t("hover.dayLinkTitle")} className={cls}>{children}</button>;
};

export default DayLink;
