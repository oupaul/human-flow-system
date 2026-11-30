import { useTranslation } from "react-i18next";
import { ApprovalProgress } from "@/types/approvalFlow";

// 走多層簽核的申請：目前第幾關、在等誰
const ApprovalProgressNote = ({ progress }: { progress?: ApprovalProgress }) => {
  const { t } = useTranslation("flows");
  if (!progress) return null;
  const who = progress.waitingNames.join("、") || t(`stepType.${progress.waitingType}`);
  return <p className="mt-1 text-xs text-muted-foreground">{t("progress", { step: progress.stepNo, total: progress.total, who })}</p>;
};

export default ApprovalProgressNote;
