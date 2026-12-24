// 手冊截圖清單。role：guest（未登入）、employee、hr、manager、admin；path 是登入後要開的網址；run 可以在截圖前操作畫面；selector 只截該元素
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { clickText, sleep } from './helpers.mjs';

export const ACCOUNTS = {
  employee: { username: 'e004@example.com' },
  employee2: { username: 'e009@example.com' },   // 還沒確認上個月考勤、有缺卡
  hr: { username: 'e002@example.com' },
  manager: { username: 'e003@example.com' },
  admin: { username: 'admin' },
};

// 截圖前的準備（所有截圖之前執行一次）：開啟「以 email 寄送 PDF 薪資單」，讓員工頁看得到 PDF 密碼卡
export const setup = async ({ api, tokenOf, tokens }) => {
  tokens.admin = await tokenOf('admin');
  await api(tokens.admin, 'PUT', '/payslip-mail/settings', { enabled: true, allowedDomains: 'example.com' }).catch(() => {});
};

const DIALOG = '[role="dialog"]';
const tab = (name) => async (page) => clickText(page, name, '[role="tab"], button');
// 兩層分頁：先點上層（群組），再點下層
const tabs = (...names) => async (page) => { for (const n of names) await clickText(page, n, '[role="tab"], button').catch(() => {}); };
const openDialog = (label) => async (page) => clickText(page, label);

export const SHOTS = [
  { role: 'guest', name: 'login', path: '/login', width: 900, height: 700 },

  // ---- 員工 ----
  { role: 'employee', name: 'portal', path: '/my', fullPage: true },
  { role: 'employee', name: 'leave-dialog', path: '/my', run: openDialog('申請請假'), selector: DIALOG },
  { role: 'employee', name: 'overtime-dialog', path: '/my', run: openDialog('申請加班'), selector: DIALOG },
  { role: 'employee', name: 'change-password', path: '/my', run: openDialog('修改密碼'), selector: DIALOG },
  { role: 'employee2', name: 'attendance', path: '/my/attendance', fullPage: true },
  { role: 'employee', name: 'attendance-confirmed', path: '/my/attendance', fullPage: true },
  { role: 'employee', name: 'payslips-locked', path: '/my/payslips' },
  { role: 'employee', name: 'payslips-open', path: '/my/payslips', fullPage: true, run: async (page, { api, tokens }) => { await api(tokens.employee, 'POST', '/my-payslips/unlock', { password: 'Demo-pass-123' }); await page.reload({ waitUntil: 'networkidle2' }); await sleep(800); await clickText(page, '查看'); await sleep(900); } },

  // ---- 人資 ----
  { role: 'hr', name: 'home', path: '/' },
  { role: 'hr', name: 'employees', path: '/employees', fullPage: true },
  { role: 'hr', name: 'employee-detail', path: '/employees', width: 900, height: 1000, run: async (page) => {
      await page.evaluate(() => { const row = [...document.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('E012')); row?.querySelector('button[title="查看詳細資料"]')?.click(); });
      await sleep(1500);
    } },
  { role: 'hr', name: 'employee-add', path: '/employees', run: openDialog('新增員工'), selector: DIALOG },
  { role: 'hr', name: 'employee-import', path: '/employees', run: openDialog('批次匯入'), selector: DIALOG },
  { role: 'hr', name: 'departments', path: '/departments' },
  { role: 'hr', name: 'leave-applications', path: '/leave-management' },
  { role: 'hr', name: 'leave-overtime', path: '/leave-management', run: tab('加班申請') },
  { role: 'hr', name: 'leave-balance', path: '/leave-management', run: tabs('餘額與結算', '假別餘額') },
  { role: 'hr', name: 'leave-settlement', path: '/leave-management', run: tabs('餘額與結算', '特休結算') },
  { role: 'hr', name: 'leave-grants', path: '/leave-management', run: tabs('餘額與結算', '假別核給') },
  { role: 'hr', name: 'leave-types', path: '/leave-management', run: tabs('設定', '假別設定'), fullPage: true },
  { role: 'hr', name: 'schedule', path: '/schedule' },
  { role: 'hr', name: 'attendance-records', path: '/attendance-records' },
  { role: 'hr', name: 'punch-today', path: '/punch' },
  { role: 'hr', name: 'punch-events', path: '/punch', run: tab('打卡紀錄') },
  { role: 'hr', name: 'punch-settings', path: '/punch', run: tab('打卡設定'), fullPage: true },
  { role: 'hr', name: 'punch-exceptions', path: '/punch', run: tab('缺卡與警示') },
  { role: 'hr', name: 'punch-requests', path: '/punch', run: tab('申請審核') },
  { role: 'hr', name: 'attendance-review', path: '/attendance-review', fullPage: true },
  { role: 'hr', name: 'attendance-review-detail', path: '/attendance-review', run: async (page) => { await page.evaluate(() => { [...document.querySelectorAll('tbody button')].find((b) => b.textContent.trim() === '核對')?.click(); }); await sleep(1200); }, selector: DIALOG },
  { role: 'hr', name: 'imports', path: '/imports', fullPage: true },
  { role: 'hr', name: 'import-door-preview', path: '/imports', width: 1360, height: 1000, run: async (page, { api, tokens }) => {
      const res = await fetch(`${process.env.DEMO_URL || 'http://localhost:18080'}/api/attendance/door-import/template`, { headers: { Authorization: `Bearer ${tokens.hr}` } });
      const file = path.join(os.tmpdir(), 'door-template.xlsx');
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      await (await page.$('#doorImportFile')).uploadFile(file);
      await sleep(400);
      await page.evaluate(() => { document.querySelector('#doorImportFile').closest('.flex-wrap').querySelector('button').click(); });
      await sleep(2200);
    }, selector: DIALOG },
  { role: 'hr', name: 'payroll', path: '/payroll', fullPage: true },
  { role: 'hr', name: 'payroll-snapshot', path: '/payroll', fullPage: true, run: async (page) => {
      await page.$eval('input[type=month]', (el) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '2026-11'); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
      await sleep(2500);
    } },
  { role: 'hr', name: 'payroll-detail', path: '/payroll', fullPage: true, run: async (page) => {
      await page.evaluate(() => { [...document.querySelectorAll('tbody button')].find((b) => b.textContent.trim() === '查看')?.click(); });
      await sleep(2500);
    } },
  { role: 'manager', name: 'home', path: '/', fullPage: true },
  { role: 'manager', name: 'leave-applications', path: '/leave-management', run: tab('請假申請') },
  { role: 'manager', name: 'attendance-records', path: '/attendance-records', fullPage: true },
  { role: 'manager', name: 'schedule', path: '/schedule', fullPage: true },
  { role: 'admin', name: 'accounts', path: '/accounts', fullPage: true },
  { role: 'admin', name: 'permissions', path: '/accounts?tab=permissions', width: 1360, height: 1150, wait: 1800 },
  { role: 'admin', name: 'audit-logs', path: '/audit-logs', fullPage: true },
  { role: 'admin', name: 'online-users', path: '/online-users', fullPage: true },
  { role: 'admin', name: 'system-status', path: '/system-status', fullPage: true, wait: 2500 },
  { role: 'admin', name: 'settings', path: '/settings', fullPage: true, wait: 1800 },
  { role: 'admin', name: 'settings-approval', path: '/settings?tab=approval', fullPage: true, wait: 1500 },
  { role: 'admin', name: 'settings-backup', path: '/settings?tab=backup', fullPage: true, wait: 2000 },
  { role: 'hr', name: 'documents', path: '/documents', fullPage: true },
  { role: 'hr', name: 'document-add', path: '/documents', width: 900, height: 900, run: async (page) => {
      await clickText(page, '新增文件'); await sleep(800);
    } },
  { role: 'hr', name: 'checklists', path: '/checklists', fullPage: true },
  { role: 'hr', name: 'checklist-templates', path: '/checklists?tab=templates', fullPage: true },
  { role: 'hr', name: 'checklist-template-edit', path: '/checklists?tab=templates', width: 1100, height: 1100, run: async (page) => {
      await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '修改')?.click(); });
      await sleep(1000);
    } },
  { role: 'admin', name: 'asset-source', path: '/settings?tab=integrations', width: 1360, height: 700, wait: 1500 },
  { role: 'hr', name: 'training', path: '/training', fullPage: true, wait: 1500 },
  { role: 'hr', name: 'training-records', path: '/training?tab=records', fullPage: true, wait: 1500 },
  { role: 'hr', name: 'training-courses', path: '/training?tab=courses', fullPage: true, wait: 1200 },
  { role: 'hr', name: 'training-session', path: '/training?tab=records', width: 1000, height: 1100, run: async (page) => { await clickText(page, '登錄上課紀錄'); await sleep(900); } },
  { role: 'employee', name: 'training-card', path: '/my', fullPage: true, wait: 1500 },
  { role: 'hr', name: 'import-training-preview', path: '/imports', width: 1360, height: 1150, run: async (page) => {
      // 虛構的既有訓練紀錄（一門已存在的課程、一門還沒建立的課程、一位查無此人）
      const header = ['員編', '姓名', '課程', '上課日期', '時數', '結果', '成績', '證書編號', '講師或機構', '到期日', '備註'];
      const rows = [header,
        ['E003', '張志豪', '職業安全衛生教育訓練（3 小時）', '2025/06/12', 3, '通過', '', '', '外部訓練機構', '', ''],
        ['E004', '李雅婷', '職業安全衛生教育訓練（3 小時）', '2025/06/12', 3, '通過', '', '', '外部訓練機構', '', ''],
        ['E009', '鄭宗翰', '職業安全衛生教育訓練（3 小時）', '2025/06/12', 3, '出席', '', '', '外部訓練機構', '', ''],
        ['E005', '黃建國', '消防安全講習', '2025/09/18', 4, '通過', '', 'F-2025-031', '地方消防單位', '2028/09/17', '自衛消防編組'],
        ['E006', '吳淑芬', '消防安全講習', '2025/09/18', 4, '通過', '', 'F-2025-032', '地方消防單位', '2028/09/17', ''],
        ['E010', '許惠君', '消防安全講習', '2025/09/18', 4, '未通過', '', '', '地方消防單位', '', '補考中'],
        ['X999', '查無此人', '消防安全講習', '2025/09/18', 4, '通過', '', '', '', '', ''],
      ];
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '訓練紀錄');
      const file = path.join(os.tmpdir(), 'training-import-demo.xlsx');
      fs.writeFileSync(file, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
      await clickText(page, '請假', '[role="combobox"]');
      await clickText(page, '教育訓練（既有的上課紀錄）', '[role="option"]');
      await (await page.$('#genericImportFile')).uploadFile(file);
      await sleep(400);
      await page.evaluate(() => { [...document.querySelector('#genericImportFile').closest('.flex-wrap').querySelectorAll('button')].find((b) => b.textContent.includes('預覽'))?.click(); });
      await sleep(2500);
      await clickText(page, '自動建立找不到的課程', 'label'); await sleep(2000);
    }, selector: DIALOG },
  { role: 'hr', name: 'bonus', path: '/bonus', fullPage: true, wait: 1200 },
  { role: 'hr', name: 'bonus-detail', path: '/bonus?sheet=1', fullPage: true, wait: 1800 },
  // 簽核：臨時指定人資為覆核人員，由管理員送審，截圖覆核人員看到的畫面；截完還原（cleanup）
  { role: 'hr', name: 'bonus-review', path: '/bonus?sheet=1', fullPage: true, wait: 1800,
    run: async (page, { api, tokens }) => {
      await api(tokens.admin, 'PUT', '/payroll/review-settings', { reviewerEmployeeIds: ['E002'], signLabels: ['製表人', '覆核'], companyName: '示範公司' });
      await api(tokens.admin, 'POST', '/bonus-sheets/1/submit');
      await page.reload({ waitUntil: 'networkidle2' });
      await new Promise((r) => setTimeout(r, 1500));
    },
    cleanup: async ({ api, tokens }) => {
      await api(tokens.admin, 'POST', '/bonus-sheets/1/withdraw').catch(() => {});
      await api(tokens.admin, 'PUT', '/payroll/review-settings', { reviewerEmployeeIds: [], signLabels: ['製表人', '覆核'], companyName: '示範公司' }).catch(() => {});
    } },
  { role: 'hr', name: 'bonus-import-preview', path: '/bonus?sheet=1', width: 1360, height: 1200, wait: 1800, run: async (page) => {
      const header = ['工程人員', '績效排名', '綜合績效分數', '工單完成數', '獎金分配比例(%)', '純工單數分配(%)', '分配差異(%)'];
      const rows = [header, ['黃建國', 1, 88.4, 52, 31.2, 28.0, 3.2], ['吳淑芬', 2, 78.1, 47, 27.5, 26.1, 1.4], ['劉俊傑', 3, 64.7, 41, 22.8, 24.4, -1.6], ['許惠君', 4, 52.3, 33, 18.5, 21.5, -3.0]];
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '績效總覽');
      const file = path.join(os.tmpdir(), 'performance-report-demo.xlsx');
      fs.writeFileSync(file, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
      await clickText(page, '從績效評比系統匯入'); await sleep(900);
      await (await page.$('#genericImportFile')).uploadFile(file); await sleep(400);
      await page.evaluate(() => { [...document.querySelector('#genericImportFile').closest('.flex-wrap').querySelectorAll('button')].find((b) => b.textContent.includes('預覽'))?.click(); });
      await sleep(2500);
      await page.evaluate(() => { const d = [...document.querySelectorAll('[role="dialog"]')].pop(); d?.setAttribute('data-shot', '1'); });
    }, selector: '[data-shot]' },
  { role: 'hr', name: 'payroll-rates', path: '/payroll', run: tab('費率與級距'), fullPage: true },
  { role: 'hr', name: 'payroll-rules', path: '/payroll', run: tab('計薪規則'), fullPage: true },
  { role: 'hr', name: 'reports-attendance', path: '/reports' },
  { role: 'hr', name: 'reports-leave', path: '/reports', run: tab('請假分析') },
  { role: 'hr', name: 'reports-department', path: '/reports', run: tab('部門比較') },
  { role: 'hr', name: 'benefits-records', path: '/seniority-benefits' },
  { role: 'hr', name: 'benefits-rules', path: '/seniority-benefits', run: tab('福利規則') },
  { role: 'hr', name: 'benefits-holiday', path: '/seniority-benefits', run: tab('節日福利'), fullPage: true },
];
