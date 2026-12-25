import { useTranslation } from "react-i18next";
import { useTheme } from "next-themes";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const OPTIONS = [["light", Sun], ["dark", Moon], ["system", Monitor]] as const;

// 淺色／深色／跟隨系統。選擇存在這台瀏覽器（每個人、每台裝置各自記住）
const ThemeToggle = ({ className }: { className?: string }) => {
  const { t } = useTranslation("common");
  const { theme = "light", setTheme, resolvedTheme } = useTheme();
  const Icon = resolvedTheme === "dark" ? Moon : Sun;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t("theme.label")} title={t("theme.label")} className={cn("h-9 w-9", className)}><Icon className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {OPTIONS.map(([value, OptionIcon]) => (
          <DropdownMenuItem key={value} onClick={() => setTheme(value)}>
            <OptionIcon className="mr-2 h-4 w-4" />{t(`theme.${value}`)}{theme === value && <Check className="ml-auto h-4 w-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export default ThemeToggle;
