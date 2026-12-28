
import { ReactNode, useState } from "react";
import { Outlet, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  LayoutDashboard,
  Users,
  Building2,
  Calendar,
  BarChart3,
  Menu,
  X,
  LogOut,
  KeyRound,
  Gift,
  Calculator,
  Fingerprint,
  CalendarRange,
  Settings as SettingsIcon,
  UserCog,
  ScrollText, Activity, UserRound, Upload, ClipboardList, ClipboardCheck, ChevronDown, Receipt, BookOpen, FileClock, ListChecks, GraduationCap, Award, HeartPulse } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/contexts/AuthContext";
import ChangePasswordDialog from "@/components/ChangePasswordDialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import ThemeToggle from "@/components/ThemeToggle";
import BackupAlert from "@/components/BackupAlert";
import { usePermissions } from "@/hooks/usePermissions";
import { useCanChangePassword } from "@/hooks/useCanChangePassword";

// 側邊選單項目 → 對應的權限功能（被管理員收回就不顯示）
const NAV_PERMISSION: Record<string, string> = {
  "/employees": "people.employeesView", "/departments": "people.departmentsView", "/documents": "people.documents", "/checklists": "people.checklists", "/training": "people.training",
  "/schedule": "attendance.scheduleView", "/attendance-records": "attendance.recordsView", "/attendance-review": "attendance.confirmReview", "/imports": "attendance.imports",
  "/payroll": "payroll.view", "/bonus": "payroll.bonus", "/seniority-benefits": "payroll.benefits",
};

const NAV_COLLAPSED_KEY = "hrms.navCollapsed";
const readCollapsed = (): Record<string, boolean> => {
  try { return JSON.parse(localStorage.getItem(NAV_COLLAPSED_KEY) ?? "{}") ?? {}; } catch { return {}; }
};

const Layout = () => {
  const { t } = useTranslation("common");
  const location = useLocation();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(readCollapsed);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const isMobile = useIsMobile();
  const { user, logout } = useAuth();
  const { revoked } = usePermissions();
  const canChangePassword = useCanChangePassword();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  const toggleSidebar = () => {
    setSidebarOpen(!sidebarOpen);
  };

  const closeSidebarIfMobile = () => {
    if (isMobile) {
      setSidebarOpen(false);
    }
  };

  const staff = user?.role === "admin" || user?.role === "hr";
  const isAdmin = user?.role === "admin";
  // 選單分組：沒有任何項目的組不顯示；組標題可收合（收合時仍保留目前所在頁面的那一項）
  const menuGroups: { key: string; items: { to: string; icon: ReactNode; label: string }[] }[] = [
    { key: "me", items: [
      { to: "/", icon: <LayoutDashboard className="h-5 w-5" />, label: t("nav.dashboard") },
      ...(user?.employeeId ? [{ to: "/my-portal", icon: <UserRound className="h-5 w-5" />, label: t("nav.myPortal") }, { to: "/my-attendance", icon: <ClipboardList className="h-5 w-5" />, label: t("nav.myAttendance") }, { to: "/my-payslips", icon: <Receipt className="h-5 w-5" />, label: t("nav.myPayslips") }] : []),
      { to: "/punch", icon: <Fingerprint className="h-5 w-5" />, label: t("nav.punch") },
      { to: "/help", icon: <BookOpen className="h-5 w-5" />, label: t("nav.help") },
    ] },
    { key: "people", items: [
      { to: "/employees", icon: <Users className="h-5 w-5" />, label: t("nav.employees") },
      { to: "/departments", icon: <Building2 className="h-5 w-5" />, label: t("nav.departments") },
      { to: "/leave-management", icon: <Calendar className="h-5 w-5" />, label: t("nav.leaveManagement") },
      { to: "/schedule", icon: <CalendarRange className="h-5 w-5" />, label: t("nav.schedule") },
      ...(staff ? [{ to: "/documents", icon: <FileClock className="h-5 w-5" />, label: t("nav.documents") }, { to: "/checklists", icon: <ListChecks className="h-5 w-5" />, label: t("nav.checklists") }, { to: "/training", icon: <GraduationCap className="h-5 w-5" />, label: t("nav.training") }] : []),
    ] },
    { key: "attendance", items: [
      { to: "/attendance-records", icon: <ClipboardList className="h-5 w-5" />, label: t("nav.attendanceRecords") },
      ...(staff ? [{ to: "/attendance-review", icon: <ClipboardCheck className="h-5 w-5" />, label: t("nav.attendanceReview") }, { to: "/imports", icon: <Upload className="h-5 w-5" />, label: t("nav.imports") }] : []),
    ] },
    { key: "payroll", items: staff ? [
      { to: "/payroll", icon: <Calculator className="h-5 w-5" />, label: t("nav.payroll") },
      { to: "/bonus", icon: <Award className="h-5 w-5" />, label: t("nav.bonus") },
      { to: "/seniority-benefits", icon: <Gift className="h-5 w-5" />, label: t("nav.seniorityBenefits") },
    ] : [] },
    { key: "analytics", items: [{ to: "/reports", icon: <BarChart3 className="h-5 w-5" />, label: t("nav.reports") }] },
    { key: "system", items: isAdmin ? [
      { to: "/accounts", icon: <UserCog className="h-5 w-5" />, label: t("nav.accounts") },
      { to: "/audit-logs", icon: <ScrollText className="h-5 w-5" />, label: t("nav.auditLogs") },
      { to: "/online-users", icon: <Activity className="h-5 w-5" />, label: t("nav.onlineUsers") },
      { to: "/system-status", icon: <HeartPulse className="h-5 w-5" />, label: t("nav.systemStatus") },
      { to: "/settings", icon: <SettingsIcon className="h-5 w-5" />, label: t("nav.settings") },
    ] : [] },
  ].map((g) => ({ ...g, items: g.items.filter((item) => !(NAV_PERMISSION[item.to] && revoked.has(NAV_PERMISSION[item.to]))) })).filter((g) => g.items.length > 0);

  const isActivePath = (to: string) => (to === "/" ? location.pathname === "/" : location.pathname === to || location.pathname.startsWith(`${to}/`));
  const toggleGroup = (key: string) => setCollapsed((c) => {
    const next = { ...c, [key]: !c[key] };
    try { localStorage.setItem(NAV_COLLAPSED_KEY, JSON.stringify(next)); } catch { /* 無痕模式存不了就算了 */ }
    return next;
  });

  return (
    <div className="flex h-screen overflow-hidden bg-gray-100">
      {/* Sidebar Overlay */}
      {sidebarOpen && isMobile && (
        <div 
          className="fixed inset-0 z-20 bg-black bg-opacity-50 transition-opacity lg:hidden"
          onClick={toggleSidebar}
        />
      )}

      {/* Sidebar */}
      <div
        className={cn(
          "fixed inset-y-0 left-0 z-30 flex w-64 transform flex-col bg-hrms-primary text-white transition-transform duration-300 ease-in-out lg:static lg:translate-x-0",
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex h-16 shrink-0 items-center justify-between px-4">
          <h1 className="text-xl font-bold">{t("appName")}</h1>
          {isMobile && (
            <Button variant="ghost" size="icon" onClick={toggleSidebar} className="text-white">
              <X className="h-6 w-6" />
            </Button>
          )}
        </div>

        <nav className="sidebar-scroll min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {menuGroups.map((group) => {
            const isCollapsed = !!collapsed[group.key];
            const visible = isCollapsed ? group.items.filter((item) => isActivePath(item.to)) : group.items;
            return (
              <div key={group.key} className="mb-1">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  aria-expanded={!isCollapsed}
                  className="flex w-full items-center justify-between rounded-md px-4 py-1 text-xs font-semibold uppercase tracking-wide text-gray-400 hover:text-white"
                >
                  {t(`nav.groups.${group.key}`)}
                  <ChevronDown className={cn("h-4 w-4 transition-transform", isCollapsed && "-rotate-90")} />
                </button>
                <ul className="space-y-0.5">
                  {visible.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.to === "/"}
                        onClick={closeSidebarIfMobile}
                        className={({ isActive }) =>
                          cn(
                            "flex items-center rounded-md px-4 py-1.5 text-sm font-medium transition-colors",
                            isActive
                              ? "bg-hrms-secondary text-white"
                              : "text-gray-300 hover:bg-hrms-dark hover:text-white"
                          )
                        }
                      >
                        {item.icon}
                        <span className="ml-3">{item.label}</span>
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </nav>
      </div>

      {/* Main Content */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Header */}
        <header className="flex h-16 items-center justify-between bg-white px-6 shadow-sm">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={toggleSidebar}
          >
            <Menu className="h-6 w-6" />
          </Button>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LanguageSwitcher />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="flex items-center">
                  <img
                    src={`https://ui-avatars.com/api/?name=${encodeURIComponent(user?.employeeName || user?.username || "User")}&background=0D8ABC&color=fff`}
                    alt="Profile"
                    className="mr-2 h-8 w-8 rounded-full"
                  />
                  <span className="max-w-[12rem] truncate">{user?.employeeName || user?.username || "User"}</span>
                  <ChevronDown className="ml-1 h-4 w-4 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{user?.username}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {canChangePassword && (
                <DropdownMenuItem onClick={() => setIsChangePasswordOpen(true)}>
                  <KeyRound className="mr-2 h-4 w-4" />
                  {t("actions.changePassword")}
                </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={handleLogout}>
                  <LogOut className="mr-2 h-4 w-4" />
                  {t("actions.logout")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 overflow-auto p-6">
          {isAdmin && <BackupAlert />}
          <Outlet />
        </main>
      </div>
      <ChangePasswordDialog open={isChangePasswordOpen} onOpenChange={setIsChangePasswordOpen} />
    </div>
  );
};

export default Layout;
