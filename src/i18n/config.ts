import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

import zhTWCommon from "./locales/zh-TW/common.json";
import zhTWAuth from "./locales/zh-TW/auth.json";
import zhTWDashboard from "./locales/zh-TW/dashboard.json";
import zhTWEmployees from "./locales/zh-TW/employees.json";
import zhTWDepartments from "./locales/zh-TW/departments.json";
import zhTWLeaveManagement from "./locales/zh-TW/leaveManagement.json";
import zhTWMyPortal from "./locales/zh-TW/myPortal.json";
import zhTWSettings from "./locales/zh-TW/settings.json";
import zhTWAccounts from "./locales/zh-TW/accounts.json";
import zhTWAudit from "./locales/zh-TW/audit.json";
import zhTWReports from "./locales/zh-TW/reports.json";
import zhTWSeniorityBenefits from "./locales/zh-TW/seniorityBenefits.json";
import zhTWPayroll from "./locales/zh-TW/payroll.json";
import zhTWPunch from "./locales/zh-TW/punch.json";
import zhTWSchedule from "./locales/zh-TW/schedule.json";
import zhTWToast from "./locales/zh-TW/toast.json";
import zhTWFlows from "./locales/zh-TW/flows.json";
import zhTWDocuments from "./locales/zh-TW/documents.json";
import zhTWChecklists from "./locales/zh-TW/checklists.json";
import zhTWTraining from "./locales/zh-TW/training.json";
import zhTWBonus from "./locales/zh-TW/bonus.json";
import zhTWSystemStatus from "./locales/zh-TW/systemStatus.json";

import enCommon from "./locales/en/common.json";
import enAuth from "./locales/en/auth.json";
import enDashboard from "./locales/en/dashboard.json";
import enEmployees from "./locales/en/employees.json";
import enDepartments from "./locales/en/departments.json";
import enLeaveManagement from "./locales/en/leaveManagement.json";
import enMyPortal from "./locales/en/myPortal.json";
import enSettings from "./locales/en/settings.json";
import enAccounts from "./locales/en/accounts.json";
import enAudit from "./locales/en/audit.json";
import enReports from "./locales/en/reports.json";
import enSeniorityBenefits from "./locales/en/seniorityBenefits.json";
import enPayroll from "./locales/en/payroll.json";
import enPunch from "./locales/en/punch.json";
import enSchedule from "./locales/en/schedule.json";
import enToast from "./locales/en/toast.json";
import enFlows from "./locales/en/flows.json";
import enDocuments from "./locales/en/documents.json";
import enChecklists from "./locales/en/checklists.json";
import enTraining from "./locales/en/training.json";
import enBonus from "./locales/en/bonus.json";
import enSystemStatus from "./locales/en/systemStatus.json";

import jaCommon from "./locales/ja/common.json";
import jaAuth from "./locales/ja/auth.json";
import jaDashboard from "./locales/ja/dashboard.json";
import jaEmployees from "./locales/ja/employees.json";
import jaDepartments from "./locales/ja/departments.json";
import jaLeaveManagement from "./locales/ja/leaveManagement.json";
import jaMyPortal from "./locales/ja/myPortal.json";
import jaSettings from "./locales/ja/settings.json";
import jaAccounts from "./locales/ja/accounts.json";
import jaAudit from "./locales/ja/audit.json";
import jaReports from "./locales/ja/reports.json";
import jaSeniorityBenefits from "./locales/ja/seniorityBenefits.json";
import jaPayroll from "./locales/ja/payroll.json";
import jaPunch from "./locales/ja/punch.json";
import jaSchedule from "./locales/ja/schedule.json";
import jaToast from "./locales/ja/toast.json";
import jaFlows from "./locales/ja/flows.json";
import jaDocuments from "./locales/ja/documents.json";
import jaChecklists from "./locales/ja/checklists.json";
import jaTraining from "./locales/ja/training.json";
import jaBonus from "./locales/ja/bonus.json";
import jaSystemStatus from "./locales/ja/systemStatus.json";

export const SUPPORTED_LANGUAGES = [
  { code: "zh-TW", labelKey: "language.zhTW" },
  { code: "en", labelKey: "language.en" },
  { code: "ja", labelKey: "language.ja" },
] as const;

const resources = {
  "zh-TW": {
    common: zhTWCommon,
    auth: zhTWAuth,
    dashboard: zhTWDashboard,
    employees: zhTWEmployees,
    departments: zhTWDepartments,
    leaveManagement: zhTWLeaveManagement,
    myPortal: zhTWMyPortal,
    settings: zhTWSettings,
    accounts: zhTWAccounts,
    audit: zhTWAudit,
    reports: zhTWReports,
    seniorityBenefits: zhTWSeniorityBenefits,
    payroll: zhTWPayroll,
    punch: zhTWPunch,
    schedule: zhTWSchedule,
    toast: zhTWToast,
    flows: zhTWFlows,
    documents: zhTWDocuments,
    checklists: zhTWChecklists,
    training: zhTWTraining,
    bonus: zhTWBonus,
    systemStatus: zhTWSystemStatus,
  },
  en: {
    common: enCommon,
    auth: enAuth,
    dashboard: enDashboard,
    employees: enEmployees,
    departments: enDepartments,
    leaveManagement: enLeaveManagement,
    myPortal: enMyPortal,
    settings: enSettings,
    accounts: enAccounts,
    audit: enAudit,
    reports: enReports,
    seniorityBenefits: enSeniorityBenefits,
    payroll: enPayroll,
    punch: enPunch,
    schedule: enSchedule,
    toast: enToast,
    flows: enFlows,
    documents: enDocuments,
    checklists: enChecklists,
    training: enTraining,
    bonus: enBonus,
    systemStatus: enSystemStatus,
  },
  ja: {
    common: jaCommon,
    auth: jaAuth,
    dashboard: jaDashboard,
    employees: jaEmployees,
    departments: jaDepartments,
    leaveManagement: jaLeaveManagement,
    myPortal: jaMyPortal,
    settings: jaSettings,
    accounts: jaAccounts,
    audit: jaAudit,
    reports: jaReports,
    seniorityBenefits: jaSeniorityBenefits,
    payroll: jaPayroll,
    punch: jaPunch,
    schedule: jaSchedule,
    toast: jaToast,
    flows: jaFlows,
    documents: jaDocuments,
    checklists: jaChecklists,
    training: jaTraining,
    bonus: jaBonus,
    systemStatus: jaSystemStatus,
  },
};

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: "zh-TW",
    supportedLngs: ["zh-TW", "en", "ja"],
    defaultNS: "common",
    ns: ["common", "auth", "dashboard", "employees", "departments", "leaveManagement", "myPortal", "settings", "accounts", "reports", "seniorityBenefits", "payroll", "punch", "schedule", "audit", "toast", "flows", "documents", "checklists", "training", "bonus", "systemStatus"],
    interpolation: {
      escapeValue: false,
    },
    detection: {
      order: ["localStorage", "navigator"],
      caches: ["localStorage"],
      lookupLocalStorage: "hrms_language",
    },
  });

export default i18n;
