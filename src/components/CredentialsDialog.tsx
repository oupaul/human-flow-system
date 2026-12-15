import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface Credential {
  employeeId: string;
  name: string;
  username: string;
  password: string;
}

// CSV 欄位加引號，並避免試算表把開頭的符號當成公式
const cell = (v: string) => `"${v.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;

// 臨時密碼只在新增帳號或重設的當下顯示一次；點對話框外面不會關閉，避免誤觸後找不回來
const CredentialsDialog = ({ items, onClose }: { items: Credential[]; onClose: () => void }) => {
  const { t } = useTranslation(["accounts", "common"]);
  const header = [t("common:table.name"), t("accounts:credentials.employeeId"), t("accounts:resetResult.username"), t("accounts:resetResult.password")];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(items.map((c) => `${c.name}\t${c.username}\t${c.password}`).join("\n"));
      toast.success(t("accounts:credentials.copied"));
    } catch {
      toast.error(t("common:common.operationFailed"));
    }
  };

  const download = () => {
    const lines = [header, ...items.map((c) => [c.name, c.employeeId, c.username, c.password])].map((row) => row.map(cell).join(","));
    const url = URL.createObjectURL(new Blob([`\uFEFF${lines.join("\r\n")}\r\n`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "temporary-passwords.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={items.length > 0} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl" onPointerDownOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t("accounts:credentials.title")}</DialogTitle>
          <DialogDescription>{t("accounts:credentials.description")}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>{header.map((h) => <TableHead key={h}>{h}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {items.map((c) => (
                <TableRow key={c.username}>
                  <TableCell>{c.name}</TableCell>
                  <TableCell>{c.employeeId}</TableCell>
                  <TableCell className="font-mono text-xs">{c.username}</TableCell>
                  <TableCell className="select-all font-mono font-semibold">{c.password}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={copy}><Copy className="mr-2 h-4 w-4" />{t("accounts:credentials.copy")}</Button>
          <Button variant="outline" onClick={download}><Download className="mr-2 h-4 w-4" />{t("accounts:credentials.download")}</Button>
          <Button onClick={onClose}>{t("accounts:credentials.done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default CredentialsDialog;
