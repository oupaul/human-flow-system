
import TeamSchedule from "@/pages/TeamSchedule";
import { ThemeProvider } from "next-themes";
import PrintLightMode from "@/components/PrintLightMode";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import Dashboard from "./pages/Dashboard";
import Employees from "./pages/Employees";
import Departments from "./pages/Departments";
import LeaveManagement from "./pages/LeaveManagement";
import Reports from "./pages/Reports";
import SeniorityBenefits from "./pages/SeniorityBenefits";
import Payroll from "./pages/Payroll";
import Imports from "./pages/Imports";
import AttendanceRecords from "./pages/AttendanceRecords";
import PayrollPrint from "./pages/PayrollPrint";
import MyAttendance from "./pages/MyAttendance";
import MyPayslips from "./pages/MyPayslips";
import PayslipPrint from "./pages/PayslipPrint";
import AttendanceReview from "./pages/AttendanceReview";
import SystemStatus from "./pages/SystemStatus";
import Punch from "./pages/Punch";
import Schedule from "./pages/Schedule";
import Settings from "./pages/Settings";
import Accounts from "./pages/Accounts";
import AuditLogs from "./pages/AuditLogs";
import OnlineUsers from "./pages/OnlineUsers";
import Login from "./pages/Login";
import SsoCallback from "./pages/SsoCallback";
import MyPortal from "./pages/MyPortal";
import NotFound from "./pages/NotFound";
import Help from "./pages/Help";
import Documents from "./pages/Documents";
import Checklists from "./pages/Checklists";
import Training from "./pages/Training";
import Bonus from "./pages/Bonus";
import Layout from "./components/Layout";
import EmployeeLayout from "./components/EmployeeLayout";
import ProtectedRoute from "./components/ProtectedRoute";
import RoleRoute from "./components/RoleRoute";
import { AuthProvider } from "./contexts/AuthContext";
import { STAFF_ROLES } from "./services/authApi";

const queryClient = new QueryClient();

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="light" enableSystem storageKey="hrms-theme" disableTransitionOnChange>
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <PrintLightMode />
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/sso-callback" element={<SsoCallback />} />
            <Route element={<ProtectedRoute />}>
              <Route element={<RoleRoute allow={["employee"]} fallback="/" />}>
                <Route path="/my" element={<EmployeeLayout />}>
                  <Route index element={<MyPortal />} />
                  <Route path="attendance" element={<MyAttendance />} />
                  <Route path="payslips" element={<MyPayslips />} />
                  <Route path="schedule" element={<TeamSchedule />} />
                  <Route path="help" element={<Help />} />
                </Route>
              </Route>
              <Route path="/print/payslip/:month" element={<PayslipPrint />} />
              <Route element={<RoleRoute allow={["admin", "hr"]} fallback="/" />}>
                <Route path="/print/payroll/:month" element={<PayrollPrint />} />
              </Route>
              <Route element={<RoleRoute allow={[...STAFF_ROLES]} fallback="/my" />}>
                <Route path="/" element={<Layout />}>
                  <Route index element={<Dashboard />} />
                  <Route path="my-portal" element={<MyPortal />} />
                  <Route path="my-attendance" element={<MyAttendance />} />
                  <Route path="my-payslips" element={<MyPayslips />} />
                  <Route path="help" element={<Help />} />
                  <Route path="employees" element={<Employees />} />
                  <Route path="departments" element={<Departments />} />
                  <Route path="leave-management" element={<LeaveManagement />} />
                  <Route path="reports" element={<Reports />} />
                  <Route path="punch" element={<Punch />} />
                  <Route path="schedule" element={<Schedule />} />
                  <Route path="attendance-records" element={<AttendanceRecords />} />
                  <Route element={<RoleRoute allow={["admin", "hr"]} fallback="/" />}>
                    <Route path="seniority-benefits" element={<SeniorityBenefits />} />
                    <Route path="payroll" element={<Payroll />} />
                    <Route path="bonus" element={<Bonus />} />
                    <Route path="imports" element={<Imports />} />
                    <Route path="documents" element={<Documents />} />
                    <Route path="checklists" element={<Checklists />} />
                    <Route path="training" element={<Training />} />
                    <Route path="attendance-review" element={<AttendanceReview />} />
                  </Route>
                  <Route element={<RoleRoute allow={["admin"]} fallback="/" />}>
                    <Route path="settings" element={<Settings />} />
                    <Route path="accounts" element={<Accounts />} />
                    <Route path="audit-logs" element={<AuditLogs />} />
                    <Route path="online-users" element={<OnlineUsers />} />
                    <Route path="system-status" element={<SystemStatus />} />
                  </Route>
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Route>
            </Route>
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
  </ThemeProvider>
);

export default App;
