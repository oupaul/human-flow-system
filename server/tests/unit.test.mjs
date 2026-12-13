// 不需要資料庫的規則測試
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { translate, translateBody } from '../i18n/translate.js';
import { beginLoginAttempt, loginSucceeded } from '../loginGuard.js';
import { reviewBlock } from '../accessControl.js';
import { randomPassword } from '../passwords.js';
import { formatLeaveAmount } from '../leaveFormat.js';
import { calculateOvertimePay, classifyScheduledOrCalendar } from '../payrollVariable.js';
import { calculateItem } from '../insuranceCalc.js';
import { normalizeSmbConfig } from '../backupSettings.js';

const MIN = 60 * 1000;

test('登入：同帳號同 IP 錯 5 次鎖 15 分鐘，之後解鎖', () => {
  const t = 1_000_000;
  for (let i = 0; i < 5; i += 1) assert.equal(beginLoginAttempt('u1', '1.1.1.1', t).blocked, false);
  assert.equal(beginLoginAttempt('U1 ', '1.1.1.1', t + MIN).blocked, true);
  assert.equal(beginLoginAttempt('u1', '1.1.1.1', t + 16 * MIN).blocked, false);
});

test('登入：換 IP 猜同一帳號，累計 20 次也會鎖', () => {
  const t = 2_000_000;
  for (let i = 0; i < 20; i += 1) assert.equal(beginLoginAttempt('u2', `10.0.0.${i}`, t).blocked, false);
  assert.equal(beginLoginAttempt('u2', '10.0.1.1', t).blocked, true);
});

test('登入：同 IP 掃很多帳號，累計 30 次會鎖', () => {
  const t = 3_000_000;
  for (let i = 0; i < 30; i += 1) assert.equal(beginLoginAttempt(`scan${i}`, '9.9.9.9', t).blocked, false);
  assert.equal(beginLoginAttempt('scan-next', '9.9.9.9', t).blocked, true);
});

test('登入：成功後清除該帳號的失敗次數', () => {
  const t = 4_000_000;
  for (let i = 0; i < 4; i += 1) beginLoginAttempt('u3', '2.2.2.2', t);
  beginLoginAttempt('u3', '2.2.2.2', t);
  loginSucceeded('u3', '2.2.2.2');
  assert.equal(beginLoginAttempt('u3', '2.2.2.2', t).blocked, false);
});

test('審核規則', () => {
  const who = (role, employeeId, extra = {}) => ({ role, employeeId, department: 'A', gmId: 'GM', isGm: false, isDeputy: false, ...extra });
  const app = (employeeId, role = 'employee', department = 'A') => ({ employeeId, role, department });
  assert.equal(reviewBlock(who('admin', 'X'), app('X')), 'self');
  assert.equal(reviewBlock(who('hr', 'GM', { isGm: true }), app('GM', 'hr')), 'self');
  assert.equal(reviewBlock(who('hr', 'H'), app('GM')), 'gm_application');
  assert.equal(reviewBlock(who('admin', 'X'), app('GM')), null);
  assert.equal(reviewBlock(who('admin', 'X'), app('M', 'manager')), 'needs_gm');
  assert.equal(reviewBlock(who('hr', 'D', { isDeputy: true }), app('M', 'manager')), null);
  assert.equal(reviewBlock(who('hr', 'D', { isDeputy: true }), app('D', 'hr')), 'self');
  assert.equal(reviewBlock(who('admin', 'X', { gmId: null }), app('M', 'manager')), null);
  assert.equal(reviewBlock(who('hr', 'H', { gmId: null }), app('M', 'manager')), 'needs_admin');
  assert.equal(reviewBlock(who('manager', 'M'), app('E', 'employee', 'B')), 'other_department');
  assert.equal(reviewBlock(who('manager', 'M'), app('E')), null);
  assert.equal(reviewBlock(who('employee', 'E2'), app('E')), 'not_staff');
});

test('臨時密碼：12 碼、不含易混淆字元、不重複', () => {
  const set = new Set(Array.from({ length: 200 }, () => randomPassword()));
  assert.equal(set.size, 200);
  for (const p of set) assert.match(p, /^[A-HJ-NP-Za-km-z2-9]{12}$/);
});

test('SMB 設定：擋下可能被當成指令的字元', () => {
  const ok = normalizeSmbConfig({ smbHost: 'nas.local', smbShare: '/backup/', smbFolder: 'a\\b 中文', smbUsername: 'DOM\\user' });
  assert.deepEqual(ok, { smbHost: 'nas.local', smbShare: 'backup', smbFolder: 'a/b 中文', smbUsername: 'user', smbDomain: 'DOM' });
  for (const bad of [{ smbHost: '-L' }, { smbHost: 'a b' }, { smbShare: 'a;b' }, { smbFolder: '../x' }, { smbFolder: 'a"; !id' }, { smbUsername: 'a\nb' }]) {
    assert.throws(() => normalizeSmbConfig(bad), JSON.stringify(bad));
  }
});

// ---- 後端訊息多語系 --------------------------------------------------------------------
const serverDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HAN = /[一-鿿]/;

// 從原始碼找出「會回給畫面」的訊息：error/message 欄位、各種 Error 類別、錯誤處理的預設訊息
function apiMessages() {
  const found = new Map();
  const re = /(?:\berror:\s*|\bmessage:\s*|new [A-Za-z]*Error\(\s*(?:\d+,\s*|'[A-Za-z_]+',\s*)?(?:'[A-Za-z_]+',\s*)?|\bbad\(|handle[A-Za-z]*Error\(res, error, |\bfail\(res, error, )(['`])((?:\\.|(?!\1).)*)\1/g;
  for (const file of fs.readdirSync(serverDir).filter((f) => f.endsWith('.js') && !/^(seed|auto-seed|migrate|fix-)/.test(f))) {
    for (const line of fs.readFileSync(path.join(serverDir, file), 'utf8').split('\n')) {
      if (/console\.|^\s*\/\//.test(line)) continue;
      for (const m of line.matchAll(re)) if (HAN.test(m[2])) found.set(m[2], file);
    }
  }
  return found;
}

test('每則 API 訊息都有英文與日文對照', () => {
  const missing = [];
  for (const [raw, file] of apiMessages()) {
    if (raw.includes('${') && /\$\{[^}]*(`|$)/.test(raw)) continue; // 巢狀樣板無法由原始碼還原
    const sample = raw.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '7').replace(/\\n/g, '\n').replace(/\\\\/g, '\\');
    for (const lang of ['en', 'ja']) {
      if (translate(sample, lang) === sample) missing.push(`${file}\t${lang}\t${raw}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('翻譯：帶值、清單與未知訊息', () => {
  assert.equal(translate('補休餘額不足，目前可用 3 小時', 'en'), 'Not enough comp time; 3 hours available');
  assert.equal(translate('王小明（A01）已有請假申請 2 筆、打卡紀錄 5 筆，無法刪除，以免歷史資料失去對象。請改用「離職」處理。', 'en'),
    '王小明 (A01) already has 2 × leave requests, 5 × punch records and cannot be deleted. Use "terminate" instead.');
  assert.equal(translate('沒有對照的訊息', 'en'), '沒有對照的訊息');
  assert.equal(translate('權限不足', 'zh-TW'), '權限不足');
  assert.deepEqual(translateBody({ error: '權限不足', reason: '權限不足', failed: [{ error: '找不到帳號' }] }, 'en'),
    { error: 'Insufficient permission', reason: '權限不足', failed: [{ error: 'Account not found' }] });
});

// ---- 官方投保級距資料的解析 ------------------------------------------------------------------
import { parseLabor, parsePension, parseHealth, effectiveFromTitle, rocToIso, validate } from '../bracketSync.js';

test('官方級距：民國日期與資料集名稱', () => {
  assert.equal(rocToIso('1150101'), '2026-01-01');
  assert.equal(rocToIso('0940701'), '2005-07-01');
  assert.equal(rocToIso('abc'), null);
  assert.equal(effectiveFromTitle('115年1月全民健康保險投保金額分級表'), '2026-01-01');
  assert.equal(effectiveFromTitle('111年7月全民健康保險投保金額分級表'), '2022-07-01');
  assert.equal(effectiveFromTitle('104年全民健康保險投保金額分級表'), '2015-01-01');
});

test('官方級距：勞保只取「一般勞工」且最新的生效日', () => {
  const csv = '﻿適用起日,序號,身分別,投保薪資等級,月薪資總額,月投保薪資\n'
    + '1140101,1,一般勞工,1,28590元以下,28590\n1150101,1,一般勞工,1,29500元以下,29500\n1150101,2,一般勞工,2,29501元至30300元,30300\n'
    + '1150101,1,部分工時勞工,1,11100元以下,11100\n';
  assert.deepEqual(parseLabor(csv), { effectiveDate: '2026-01-01', amounts: [29500, 30300] });
});

test('官方級距：勞退與健保', () => {
  const pension = '等級,實際工資/執行業務所得,月提繳工資金額/月提繳執行業務所得金額,生效日,備註\n1,1500以下,1500,1150101,\n2,1501至3000,"3,000",1150101,\n';
  assert.deepEqual(parsePension(pension), { effectiveDate: '2026-01-01', amounts: [1500, 3000] });
  const health = '組別級距,投保等級,月投保金額（元）,實際薪資月額（元）\n第一組級距1200元,1,29500,29500以下\n第二組級距1500元,2,30300,29501-30300\n';
  assert.deepEqual(parseHealth(health, '2026-01-01'), { effectiveDate: '2026-01-01', amounts: [29500, 30300] });
  assert.throws(() => parsePension('a,b\n1,2\n'), /找不到欄位/);
});

test('官方級距：金額檢查', () => {
  const levels = (n, start = 29500) => Array.from({ length: n }, (_, i) => start + i * 100);
  assert.equal(validate('labor', [...levels(11), ...levels(11)]).length, 11, '重複的金額只算一次');
  assert.throws(() => validate('labor', levels(3)), /不在合理範圍/);
  assert.throws(() => validate('labor', [...levels(10), -5]), /正整數/);
  assert.throws(() => validate('labor', [...levels(10), 1.5]), /正整數/);
  assert.throws(() => validate('health', levels(40, 200)), /金額範圍/);
});

// ---- 官方保險費率的解析與反推 -------------------------------------------------------------
import { roundHalfUp, parseLaborShare, parseHealthShare, fitLaborShare, fitHealthRate, fitAverageDependents, effectiveFromNotice } from '../rateSync.js';

const laborCsv = (rate = 11.5, worker = 0.2, employer = 0.7) => {
  const lines = ['序號,勞保普通費率,就保費率,投保薪資,勞工應負擔保費金額,單位應負擔保費金額'];
  [11100, 12540, 13500, 15840, 16500, 17280, 29500, 45800].forEach((salary, i) => {
    const part = (s) => roundHalfUp(salary * rate / 100 * s) + roundHalfUp(salary * 0.01 * s);
    lines.push(`${i + 1},${rate}%,1%,${salary},${part(worker)},${part(employer)}`);
  });
  return lines.join('\n');
};
const healthCsv = (rate = 5.17, avg = 0.56) => {
  const lines = ['投保金額等級,月投保金額,本人負擔金額（負擔比率30%）,本人+1眷口負擔金額,本人+2眷口負擔金額,本人+3眷口負擔金額,投保單位負擔金額（負擔比率60%）,政府補助金額（補助比率10%）'];
  for (let i = 0; i < 25; i++) {
    const salary = 29500 + i * 1700;
    const self = roundHalfUp(salary * rate / 100 * 0.3);
    lines.push(`${i + 1},${salary},${self},${self * 2},${self * 3},${self * 4},${roundHalfUp(salary * rate / 100 * 0.6 * (1 + avg))},${roundHalfUp(salary * rate / 100 * 0.1)}`);
  }
  return lines.join('\n');
};

test('官方費率：十進位四捨五入不受浮點誤差影響', () => {
  assert.equal(roundHalfUp(678.4999999999), 679);
  assert.equal(roundHalfUp(0.285 * 100 / 100), 0);
  assert.equal(roundHalfUp(457.545), 458);
});

test('官方費率：日期取自說明文字', () => {
  assert.equal(effectiveFromNotice('勞工保險…保險費分擔金額表(自115年1月1日起適用)'), '2026-01-01');
  assert.equal(effectiveFromNotice('沒有日期'), null);
});

test('官方費率：勞保直接取費率、反推負擔比例', () => {
  const { items } = parseLaborShare(laborCsv(), '2026-01-01');
  assert.deepEqual(items.map((i) => [i.key, i.value, i.basis]), [['laborRate', 12.5, 'direct'], ['laborEmploymentRate', 1, 'direct'], ['laborEmployeeShare', 20, 'derived'], ['laborEmployerShare', 70, 'derived']]);
  // 116 年版：普通事故 12%、就業保險 1%
  assert.equal(parseLaborShare(laborCsv(12), '2027-01-01').items[0].value, 13);
});

test('官方費率：健保反推費率與平均眷口數，比率取自標題', () => {
  const { items } = parseHealthShare(healthCsv(), '2026-01-01');
  assert.deepEqual(items.map((i) => [i.key, i.value, i.basis]), [
    ['healthRate', 5.17, 'derived'], ['healthEmployeeShare', 30, 'direct'], ['healthEmployerShare', 60, 'direct'],
    ['healthAvgDependents', 0.56, 'derived'], ['healthDependentCap', 3, 'direct'],
  ]);
  assert.equal(parseHealthShare(healthCsv(4.69, 0.58), '2020-01-01').items[0].value, 4.69);
});

test('官方費率：金額無法完全吻合就拒絕，不給猜測值', () => {
  const tampered = healthCsv().replace(/^(1,29500,)\d+/m, '$1999');
  assert.throws(() => parseHealthShare(tampered, '2026-01-01'), /無法用金額驗證健保費率/);
  const laborBad = laborCsv().replace(/^(3,11\.5%,1%,13500,)\d+/m, '$11');
  assert.throws(() => parseLaborShare(laborBad, '2026-01-01'), /無法用金額驗證勞保/);
  assert.throws(() => parseLaborShare(laborCsv().replace('11.5%', '12%').split('\n').map((l, i) => (i === 2 ? l.replace('12%', '11.5%') : l)).join('\n'), '2026-01-01'), /不同的費率/);
  assert.equal(fitHealthRate([{ salary: 30000, self: 1, employer: 1 }], 30), null);
  assert.equal(fitAverageDependents([{ salary: 30000, self: 0, employer: 7 }], 5.17, 60), null);
  assert.equal(fitLaborShare([{ salary: 30000, normalRate: 11.5, employmentRate: 1, worker: 1, employer: 1 }], 'worker'), null);
});

test('年資福利階梯金額：每階一個資格日，最後一階之後可每年固定金額', async () => {
  const { eligibleDatesInWindow, parseTiers } = await import('../seniorityBenefits.js');
  const tiers = JSON.stringify([{ years: 1, amount: 3600 }, { years: 2, amount: 6000 }, { years: 3, amount: 10000 }]);
  const rule = { tiers, tierRepeatEveryYears: 1, tierRepeatAmount: null };
  const dates = (from, to) => eligibleDatesInWindow('2020-03-15', rule, from, to).map((d) => [d.date, d.years, d.amount]);
  assert.deepEqual(dates('2021-01-01', '2024-12-31'), [['2021-03-15', 1, 3600], ['2022-03-15', 2, 6000], ['2023-03-15', 3, 10000], ['2024-03-15', 4, 10000]], '之後每年發最後一階的金額');
  assert.deepEqual(dates('2025-01-01', '2026-12-31'), [['2025-03-15', 5, 10000], ['2026-03-15', 6, 10000]]);
  assert.deepEqual(eligibleDatesInWindow('2020-03-15', { ...rule, tierRepeatAmount: 12000 }, '2024-01-01', '2024-12-31').map((d) => d.amount), [12000], '可另外指定之後的固定金額');
  assert.deepEqual(eligibleDatesInWindow('2020-03-15', { tiers, tierRepeatEveryYears: null }, '2024-01-01', '2030-12-31'), [], '不設重複就只有階梯那幾次');
  // 只看一段日期時，每階仍依到職日起算滿幾年
  assert.deepEqual(eligibleDatesInWindow('2020-03-15', rule, '2022-01-01', '2022-12-31').map((d) => d.years), [2]);
  // 舊的單一金額規則不受影響
  assert.deepEqual(eligibleDatesInWindow('2020-03-15', { startYears: 3, repeatEveryYears: 2, amount: 5000 }, '2023-01-01', '2026-12-31').map((d) => [d.years, d.amount]), [[3, 5000], [5, 5000]]);
  const one = [{ percent: 100, afterMonths: 0 }];
  assert.deepEqual(parseTiers('[{"years":2,"amount":"6000"},{"years":1,"amount":3600}]'), [{ years: 1, amount: 3600, note: null, splits: one }, { years: 2, amount: 6000, note: null, splits: one }]);
  assert.deepEqual(parseTiers('壞掉'), []);
});

test('年資福利分期：留任獎金分二次發放，第二期是第一期資格日之後再過幾個月，尾差在最後一期', async () => {
  const { eligibleDatesInWindow, installmentsOf, addMonths } = await import('../seniorityBenefits.js');
  const tiers = JSON.stringify([
    { years: 1, amount: 12000, note: '主管致詞、留任對談', splits: [{ percent: 70, afterMonths: 0 }, { percent: 30, afterMonths: 3 }] },
    { years: 3, amount: 25000, splits: [{ percent: 70, afterMonths: 0 }, { percent: 30, afterMonths: 3 }] },
    { years: 10, amount: 100000, note: '3 日散步假、獎座', splits: [{ percent: 70, afterMonths: 0 }, { percent: 30, afterMonths: 6 }] },
    { years: 15, amount: 150000, splits: [{ percent: 60, afterMonths: 0 }, { percent: 40, afterMonths: 12 }] },
  ]);
  const rule = { tiers, tierRepeatEveryYears: null };
  const all = eligibleDatesInWindow('2020-01-31', rule, '2020-01-01', '2040-12-31').map((d) => [d.date, d.years, d.installmentNo, d.installmentTotal, d.amount]);
  assert.deepEqual(all, [
    ['2021-01-31', 1, 1, 2, 8400], ['2021-04-30', 1, 2, 2, 3600], // 1/31 加 3 個月取月底 4/30
    ['2023-01-31', 3, 1, 2, 17500], ['2023-04-30', 3, 2, 2, 7500],
    ['2030-01-31', 10, 1, 2, 70000], ['2030-07-31', 10, 2, 2, 30000],
    ['2035-01-31', 15, 1, 2, 90000], ['2036-01-31', 15, 2, 2, 60000],
  ], '滿 25 年後沒有設定就不再發');
  assert.equal(addMonths('2021-01-31', 1), '2021-02-28');
  assert.equal(addMonths('2020-01-31', 1), '2020-02-29');
  // 只看一段日期：第二期落在區間內、第一期在區間外也會出現
  assert.deepEqual(eligibleDatesInWindow('2020-01-31', rule, '2021-03-01', '2021-06-30').map((d) => [d.installmentNo, d.amount]), [[2, 3600]]);
  assert.equal(eligibleDatesInWindow('2020-01-31', rule, '2021-01-01', '2021-01-31')[0].note, '主管致詞、留任對談');
  // 尾差：三期各 33.33%，最後一期補齊
  assert.deepEqual(installmentsOf({ years: 1, amount: 10000, splits: [{ percent: 33.33, afterMonths: 0 }, { percent: 33.33, afterMonths: 1 }, { percent: 33.34, afterMonths: 2 }] }).map((p) => p.amount), [3333, 3333, 3334]);
});

test('節日福利年資階梯：節日當天到職滿幾個月取最高一階，未達門檻不發', async () => {
  const { holidayTierPayout, parseHolidayTiers } = await import('../holidayBenefits.js');
  const tiers = parseHolidayTiers(JSON.stringify([{ minMonths: 36, amount: 3000 }, { minMonths: 3, amount: 1000 }, { minMonths: 12, amount: 2000 }]));
  assert.deepEqual(tiers.map((t) => t.minMonths), [3, 12, 36], '依月數排序');
  const people = [
    { employeeId: 'A', name: 'a', joinDate: '2026-04-01' },  // 端午 6/19：未滿 3 個月（6/19 < 7/1）
    { employeeId: 'B', name: 'b', joinDate: '2026-03-19' },  // 剛好滿 3 個月
    { employeeId: 'C', name: 'c', joinDate: '2025-06-19' },  // 剛好滿 1 年
    { employeeId: 'D', name: 'd', joinDate: '2023-06-20' },  // 差 1 天滿 3 年 → 滿 1 年那階
    { employeeId: 'E', name: 'e', joinDate: '2020-01-01' },  // 滿 3 年以上
  ];
  const result = holidayTierPayout(people, tiers, '2026-06-19');
  assert.deepEqual(result.rows.map((r) => [r.employeeId, r.amount]), [['B', 1000], ['C', 2000], ['D', 2000], ['E', 3000]]);
  assert.deepEqual([result.notEligible, result.headcount, result.total], [1, 4, 8000]);
  assert.deepEqual(result.summary.map((s) => [s.minMonths, s.count]), [[3, 1], [12, 2], [36, 1]]);
});

test('請假量文字：天、小時、分，補休以小時', () => {
  assert.equal(formatLeaveAmount(0.375), '3 小時');
  assert.equal(formatLeaveAmount(0.5), '4 小時');
  assert.equal(formatLeaveAmount(1.375), '1 天 3 小時');
  assert.equal(formatLeaveAmount(2), '2 天');
  assert.equal(formatLeaveAmount(0.3125), '2 小時 30 分');
  assert.equal(formatLeaveAmount(0), '0 天');
  assert.equal(formatLeaveAmount(2.5, true), '2 小時 30 分');
  assert.equal(formatLeaveAmount(10, true), '10 小時');
  assert.equal(formatLeaveAmount(null), '0 天');
});

test('排班制加班日別：有班表照班表，沒班表退回依行事曆並提示', () => {
  const tiers = { weekday: [{ fromHours: 0, toHours: 2, multiplier: 1.34 }], rest_day: [{ fromHours: 0, toHours: 2, multiplier: 1.34 }], holiday: [{ fromHours: 0, toHours: null, multiplier: 2 }] };
  const weekdayOt = { id: 1, date: '2026-10-27', startTime: '19:00', hours: 2, onHoliday: false, holidayName: null };
  const sundayOt = { id: 2, date: '2026-11-01', startTime: '10:00', hours: 2, onHoliday: true, holidayName: null };
  const holidayOt = { id: 3, date: '2026-10-10', startTime: '10:00', hours: 2, onHoliday: true, holidayName: '國慶日' };

  // 沒班表、沒考勤：依行事曆，照常計入並留提示
  const r = calculateOvertimePay([weekdayOt], tiers, 100, (a) => classifyScheduledOrCalendar(null, a));
  assert.deepEqual([r.lines[0].dayType, r.hours, r.warnings.length], ['weekday', 2, 1]);
  assert.match(r.warnings[0], /沒有班表或考勤，依行事曆判斷為平日計入/);
  assert.deepEqual(['rest_day', 'holiday'], [sundayOt, holidayOt].map((a) => calculateOvertimePay([a], tiers, 100, (x) => classifyScheduledOrCalendar(null, x)).lines[0].dayType));

  // 有班表：照排班，不看行事曆，也沒有提示（週日排上班＝平日；平日排休息日＝休息日）
  const worked = calculateOvertimePay([sundayOt], tiers, 100, (a) => classifyScheduledOrCalendar({ status: 'scheduled', note: null }, a));
  assert.deepEqual([worked.lines[0].dayType, worked.warnings.length], ['weekday', 0]);
  const off = calculateOvertimePay([weekdayOt], tiers, 100, (a) => classifyScheduledOrCalendar({ status: 'day_off', note: '休息日' }, a));
  assert.deepEqual([off.lines[0].dayType, off.warnings.length], ['rest_day', 0]);
});

test('每小時工資額進位方式', async () => {
  const { roundHourlyWage } = await import('../payrollVariable.js');
  const h = 38000 / 30 / 8;
  assert.equal(roundHourlyWage(h, 'none'), h);
  assert.equal(roundHourlyWage(h, undefined), h);
  assert.equal(roundHourlyWage(h, 'round'), 158);
  assert.equal(roundHourlyWage(h, 'ceil'), 159);
  assert.equal(roundHourlyWage(187.5, 'round'), 188);
  assert.equal(roundHourlyWage(158.00000000001, 'ceil'), 158, '浮點誤差不要多進一元');
});

test('勞保：普通事故與就業保險分開四捨五入（與勞保局繳款單一致），沒設就業保險費率就退回合併計算', () => {
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0.11, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  const comp = (salary, extra = {}) => ({ monthlySalary: 0, laborInsuredSalary: salary, healthInsuredSalary: null, pensionWage: null, fixedItems: null, payType: 'hourly', ...extra });
  // 12,540：普通事故 288＋就保 25＝313；單位 1009＋88＝1097，另加職災等 14
  const split = calculateItem(comp(12540), { ...rates, laborEmploymentRate: 1 });
  assert.deepEqual([split.laborEmployee, split.laborEmployer], [313, 1097 + 14]);
  // 沒有就業保險費率：合併 313.5 一次進位成 314
  assert.equal(calculateItem(comp(12540), rates).laborEmployee, 314);
  // 40,100：922＋80＝1002（合併算是 1002.5 進位成 1003）
  assert.equal(calculateItem(comp(40100), { ...rates, laborEmploymentRate: 1 }).laborEmployee, 1002);
  // 部分工時的較低級距：時薪人員填 11,100／12,540 不算「不在級距表內」，月薪人員或其他金額仍提示
  const brackets = { labor: [29500, 30300, 31800] };
  assert.ok(!calculateItem(comp(12540), rates, brackets).warnings.some((w) => w.includes('不在級距表內')));
  assert.ok(calculateItem(comp(12600), rates, brackets).warnings.some((w) => w.includes('勞保投保薪資 12600 不在級距表內')));
  assert.ok(calculateItem(comp(12540, { payType: 'monthly', monthlySalary: 40000 }), rates, brackets).warnings.some((w) => w.includes('勞保投保薪資 12540 不在級距表內')));
  // 時薪人員沒填健保＝沒加保，不提示；月薪人員仍提示
  assert.ok(!split.warnings.some((w) => w.includes('健保')));
  assert.ok(calculateItem(comp(40100, { payType: 'monthly', monthlySalary: 40000 }), rates).warnings.some((w) => w.includes('未填健保投保薪資')));
});

test('勞保當月加保不滿整月：先乘日數比例、再各險種分別四捨五入（29/30 的 40,100 個人 970，不是整月 1002 折算成 969）', () => {
  const rates = { laborRate: 12.5, laborEmploymentRate: 1, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0.445, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  const comp = { monthlySalary: 37000, laborInsuredSalary: 40100, healthInsuredSalary: 40100, pensionWage: 40100, fixedItems: null, payType: 'monthly' };
  const full = calculateItem(comp, rates, {});
  const partial = calculateItem(comp, rates, {}, { laborFactor: 29 / 30 });
  assert.deepEqual([full.laborEmployee, full.laborEmployer, full.laborProrated], [1002, 3687, false]);
  assert.deepEqual([partial.laborEmployee, partial.laborEmployer, partial.laborProrated], [970, 3563, true]);
  assert.equal(partial.healthEmployee, 622, '健保本身不受勞保折算影響');
});

test('健保自付：每人保費先四捨五入再乘以人數（本人＋眷屬），與健保署一致', () => {
  const rates = { laborRate: 12.5, laborEmploymentRate: 1, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0.445, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  const comp = (dependents) => ({ monthlySalary: 0, laborInsuredSalary: null, healthInsuredSalary: 50600, pensionWage: null, healthDependents: dependents, fixedItems: null, payType: 'monthly' });
  assert.equal(calculateItem(comp(0), rates, {}).healthEmployee, 785);
  assert.equal(calculateItem(comp(2), rates, {}).healthEmployee, 2355, '785 × 3，不是 784.506 × 3 ≒ 2,354');
  assert.equal(calculateItem(comp(5), rates, {}).healthEmployee, 785 * 4, '眷屬最多計 3 人');
  assert.equal(calculateItem(comp(2), rates, {}).healthEmployer, 2449, '單位負擔的算法不變');
});


test('備份檔路徑：只接受備份服務產生的檔名，不能跳出備份資料夾', async () => {
  const { resolveBackupFile, listBackupFiles } = await import('../backupHealth.js');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-'));
  try {
    fs.writeFileSync(path.join(dir, 'db-20260101-020000.sql.gz'), 'x');
    fs.writeFileSync(path.join(dir, 'uploads-20260101-020000.tar.gz'), 'yy');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'z');
    fs.writeFileSync(path.join(dir, 'db-20260101-020000.sql.gz.tmp'), 'half');
    assert.equal(path.basename(resolveBackupFile('db-20260101-020000.sql.gz', dir)), 'db-20260101-020000.sql.gz');
    for (const bad of ['notes.txt', '../db-20260101-020000.sql.gz', 'db-20260101-020000.sql.gz.tmp', '', undefined, 'db-1.sql.gz', '/etc/passwd']) {
      assert.throws(() => resolveBackupFile(bad, dir), (e) => e.status === 400, String(bad));
    }
    assert.throws(() => resolveBackupFile('db-20990101-000000.sql.gz', dir), (e) => e.status === 404);
    const files = listBackupFiles(dir);
    assert.deepEqual(files.map((f) => [f.name, f.kind, f.sizeBytes]), [['uploads-20260101-020000.tar.gz', 'uploads', 2], ['db-20260101-020000.sql.gz', 'db', 1]], '半成品與其他檔案不列出');
    assert.equal(listBackupFiles(path.join(dir, 'nope')), null, '資料夾不存在回傳 null');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('使用者活動紀錄：同一人每分鐘最多寫一次，自動輪詢的 API 不算使用', async () => {
  const { recordActivity } = await import('../userActivity.js');
  const calls = [];
  const pool = { execute: (sql, params) => { calls.push(params); return Promise.resolve([[]]); } };
  const user = { sub: 910001, username: 'u@x.invalid', role: 'employee', via: 'sso' };
  recordActivity(pool, user, '10.0.0.5', '/api/settings/backup/summary');
  recordActivity(pool, user, '10.0.0.5', '/api/health?x=1');
  assert.equal(calls.length, 0, '輪詢不算');
  recordActivity(pool, user, '10.0.0.5', '/api/employees');
  recordActivity(pool, user, '10.0.0.6', '/api/employees');
  assert.equal(calls.length, 1, '一分鐘內只寫一次');
  assert.deepEqual(calls[0], [910001, 'u@x.invalid', 'employee', '10.0.0.5', 'sso']);
  recordActivity(pool, { sub: 910002, username: 'p@x.invalid', role: 'hr' }, undefined, '/api/employees');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], [910002, 'p@x.invalid', 'hr', null, 'password'], '沒有 via 視為密碼登入');
  recordActivity(pool, null, '1.1.1.1', '/api/employees');
  assert.equal(calls.length, 2, '沒有使用者不記');
});

test('備份紀錄：沒有執行紀錄的日子改以磁碟上的備份檔為準，並分開記資料庫與附件大小', async () => {
  const { backupHistory } = await import('../backupHealth.js');
  const taipei = (offset) => new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  const [today, yesterday] = [taipei(0), taipei(-1)];
  const stamp = (d) => `${d.replace(/-/g, '')}-000001`;
  const files = [
    { name: `uploads-${stamp(today)}.tar.gz`, kind: 'uploads', sizeBytes: 303104 }, { name: `db-${stamp(today)}.sql.gz`, kind: 'db', sizeBytes: 57344 },
    { name: `db-${stamp(yesterday)}.sql.gz`, kind: 'db', sizeBytes: 50000 },   // 只有資料庫檔、沒有附件檔
    { name: 'db-20250101-000000.sql.gz.tmp', kind: 'db', sizeBytes: 1 },       // 半成品不算
  ];
  const pool = { execute: async (sql) => (sql.includes('MAX(createdAt)') ? [[{ at: null, hoursAgo: null }]] : [[]]) };
  const h = await backupHistory(pool, { workerAlive: true, smbEnabled: false, files });
  assert.deepEqual([h.days[0].local.status, h.days[0].local.source, h.days[0].local.sizeBytes, h.days[0].dbBytes, h.days[0].uploadsBytes], ['ok', 'file', 360448, 57344, 303104]);
  assert.deepEqual([h.days[1].local.status, h.days[1].local.sizeBytes, h.days[1].uploadsBytes], ['ok', 50000, null]);
  assert.equal(h.days[2].local.status, 'none');
  assert.equal(h.state, 'ok', '最近一份備份檔在 36 小時內，就算沒有執行紀錄也正常');
  assert.equal(h.streakDays, 2);
  assert.match(h.lastSuccessAt, new RegExp(`^${today} 00:00:01`));

  // 有執行紀錄的日子以紀錄為準（不被檔案蓋掉）
  const withRun = { execute: async (sql) => (sql.includes('MAX(createdAt)') ? [[{ at: `${today} 02:30:00`, hoursAgo: 1 }]] : [[{ kind: 'local', ok: 1, message: '紀錄', sizeBytes: 999, at: `${today} 02:30:00` }]]) };
  const h2 = await backupHistory(withRun, { workerAlive: true, smbEnabled: false, files });
  assert.deepEqual([h2.days[0].local.source, h2.days[0].local.sizeBytes, h2.days[0].local.message], ['run', 999, '紀錄']);
});


test('薪資單 PDF 密碼：規則、加密保存與網域清單', async () => {
  const { validatePdfPassword, encryptPassword, decryptPassword, normalizeDomains } = await import('../payslipMail.js');
  assert.equal(validatePdfPassword('Secret-pass1'), 'Secret-pass1');
  for (const bad of ['', 'short1A', '12345678', '1234567890', 'aaaaaaaa', 'abababab', 'has space1', '密碼密碼密碼密碼ab', 'x'.repeat(65)]) assert.throws(() => validatePdfPassword(bad), (e) => e.status === 400, bad);
  const stored = encryptPassword('Secret-pass1');
  assert.ok(!stored.includes('Secret'), '保存的不是明文');
  assert.notEqual(stored, encryptPassword('Secret-pass1'), '每次加密的結果不同（隨機 IV）');
  assert.equal(decryptPassword(stored), 'Secret-pass1');
  const raw = Buffer.from(stored, 'base64'); raw[raw.length - 1] ^= 1;
  assert.throws(() => decryptPassword(raw.toString('base64')), '被竄改的密文要解不開');
  assert.deepEqual(normalizeDomains('Example.com, @corp.example.com；example.com'), ['example.com', 'corp.example.com']);
  assert.deepEqual(normalizeDomains(''), []);
  for (const bad of ['no-dot', 'a b.com', 'bad_domain.com', '-x.com']) assert.throws(() => normalizeDomains(bad), (e) => e.status === 400, bad);
});

test('薪資單 PDF：產生的是 AES-256 加密檔，沒有密碼不能開啟，也不含明文', async () => {
  const { renderPayslipPdf } = await import('../payslipPdf.js');
  const slip = { month: '2026-11', payDate: '2026-12-05', employeeId: 'A01', employeeName: '範例員工', department: '行政部', earnings: [{ key: 'salary', amount: 40000 }, { key: 'hourlyPay', amount: 100, hourlyRate: 200, workHours: 0.5 }], deductions: [{ key: 'leave', label: '事假', amount: 500 }], totalEarnings: 40100, totalDeductions: 500, net: 39600, insured: { labor: 40100, health: 40100, pension: null }, serviceDays: 29 };
  const pdf = await renderPayslipPdf(slip, { password: 'Secret-pass1', company: '範例公司' });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const text = pdf.toString('latin1');
  assert.ok(text.includes('/Encrypt') && /\/V 5/.test(text), '要有 AES-256 加密字典');
  assert.ok(!text.includes('Secret-pass1') && !text.includes('範例員工') && !text.includes('39,600'), '內容與密碼都不能是明文');
  await assert.rejects(() => renderPayslipPdf(slip, { password: '' }), /密碼/);
});

test('Google 單一登入設定：兩個設定都填才啟用，網域一律小寫並去掉 @', async () => {
  const { googleConfig } = await import('../googleSso.js');
  assert.equal(googleConfig({}).enabled, false);
  assert.equal(googleConfig({ GOOGLE_CLIENT_ID: 'x' }).enabled, false, '沒有網域限制就不啟用');
  assert.equal(googleConfig({ GOOGLE_HOSTED_DOMAIN: 'example.com' }).enabled, false);
  const c = googleConfig({ GOOGLE_CLIENT_ID: ' id ', GOOGLE_HOSTED_DOMAIN: '@Example.COM ' });
  assert.deepEqual([c.enabled, c.clientId, c.hostedDomain], [true, 'id', 'example.com']);
  assert.equal(googleConfig({}).jwksUri, 'https://www.googleapis.com/oauth2/v3/certs');
});

test('門禁匯入：表頭辨識（去掉多餘空白）、日期時間格式、員工姓名比對', async () => {
  const D = await import('../doorImport.js');
  const XLSX = await import('xlsx');
  // 欄位名稱被拆開、帶空白（門禁軟體常見）
  const m = D.detectMapping([' 序 號 ', ' 門 別 ', ' 狀 態 ', ' 員 編 ', ' 姓 名 ', '部門編號', ' 部 門 ', ' 卡 號 ', '日期', '時間']);
  assert.deepEqual(m, { employeeNo: '員編', name: '姓名', date: '日期', time: '時間', door: '門別', status: '狀態', card: '卡號' });
  assert.deepEqual(D.detectMapping(['Employee ID', 'Name', 'Timestamp']), { employeeNo: 'employeeid', name: 'name', datetime: 'timestamp' });
  assert.equal(D.detectMapping(['員編', '姓名', '日期', '刷卡時間']).time, undefined, '「刷卡時間」有「日期」欄時視為日期時間欄');
  assert.equal(D.detectMapping(['員編', '姓名', '日期', '刷卡時間']).datetime, '刷卡時間');

  const serial = (Date.UTC(2026, 7, 24) - Date.UTC(1899, 11, 30)) / 86400000;
  for (const [input, expected] of [['2026/08/24', '2026-08-24'], [' 2026/08/24 ', '2026-08-24'], ['2026-8-4', '2026-08-04'], ['8/24/26', '2026-08-24'], ['24/8/2026', '2026-08-24'], ['115/09/24', '2026-09-24'], ['20260824', '2026-08-24'], [serial, '2026-08-24'], ['2026/02/31', null], ['abc', null], ['', null]]) {
    assert.equal(D.parseDate(input), expected, String(input));
  }
  for (const [input, expected] of [['16:27:53 ', '16:27:53'], ['9:15', '09:15:00'], ['下午 4:27', '16:27:00'], ['上午 12:05', '00:05:00'], ['4:27 PM', '16:27:00'], [0.5, '12:00:00'], ['25:00', null], ['', null], ['abc', null]]) {
    assert.equal(D.parseTime(input), expected, String(input));
  }
  assert.equal(D.normId('0070001'), '70001');
  assert.equal(D.normId(' 0A12 '), '0a12', '前導零後面不是數字就不動');
  assert.equal(D.normId('000'), '0');
  assert.ok(D.namesMatch('王小?', '王小彥'), '門禁軟體把罕見字變成 ?');
  assert.ok(D.namesMatch('王 小明', '王小明'));
  assert.ok(!D.namesMatch('王小明', '王大明'));
  assert.ok(!D.namesMatch('王小明', '王小明明'));

  // 表頭前面有標題列、資料列有空白與空行；解析不了的列會回報
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['刷卡報表', ''], [], [' 門 別 ', ' 狀 態 ', ' 員 編 ', ' 姓 名 ', '日期', '時間'],
    [' 大門 ', ' 辨識正確 ', ' 0070001 ', ' 範例甲 ', ' 2025/04/07 ', '08:55:00 '], ['', '', '', '', '', ''], ['大門', '辨識正確', '0070001', '範例甲', '壞日期', '09:00:00'], ['大門', '辨識正確', '', '', '2025/04/07', '09:00:00']]), '報表');
  const sheet = D.readSheet(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  assert.equal(sheet.headerRow, 2);
  const parsed = D.parseRows(sheet, D.detectMapping(sheet.headers));
  assert.deepEqual(parsed.punches.map((p) => [p.externalId, p.name, p.punchedAt, p.door, p.status]), [['0070001', '範例甲', '2025-04-07 08:55:00', '大門', '辨識正確']]);
  assert.deepEqual(parsed.invalid.map((r) => r.reason), ['日期或時間無法辨識', '沒有員編也沒有姓名']);
  assert.equal(parsed.blank, 1);

  // 只有卡號、沒有員編欄：用卡號當人員識別；三個都沒有就不能匯入
  const cardOnly = D.readSheet(XLSX.write((() => { const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet([['卡號', '姓名', '日期', '時間'], [' 0000012345 ', '範例甲', '2025/04/07', '08:55:00']]), 'x'); return w; })(), { type: 'buffer', bookType: 'xlsx' }));
  assert.deepEqual(D.parseRows(cardOnly, D.detectMapping(cardOnly.headers)).punches.map((p) => [p.externalId, p.name]), [['0000012345', '範例甲']]);
  assert.throws(() => D.parseRows(cardOnly, { date: '日期', time: '時間' }), (e) => /員編|卡號/.test(e.message));
  assert.throws(() => D.readSheet(XLSX.write((() => { const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 2]]), 'x'); return w; })(), { type: 'buffer', bookType: 'xlsx' })), (e) => e.status === 400);
});

test('門禁匯入：每天上下班（同秒重複只算一次、最早最晚、只刷一次算缺卡）', async () => {
  const { aggregateDay, DEFAULT_RULES } = await import('../doorImport.js');
  const day = (...t) => aggregateDay(t.map((x) => `2025-04-07 ${x}`), DEFAULT_RULES);
  assert.deepEqual(day('08:55:00', '08:55:00', '18:05:10'), { clockIn: '08:55:00', clockOut: '18:05:10', status: 'normal', punches: 2 });
  assert.deepEqual(day('08:55:00', '12:01:00', '13:00:00', '18:05:10'), { clockIn: '08:55:00', clockOut: '18:05:10', status: 'normal', punches: 4 }, '中間刷的忽略，取最早與最晚');
  assert.deepEqual(day('16:27:53', '16:27:53'), { clockIn: null, clockOut: '16:27:53', status: 'missing', punches: 1 }, '同一秒兩筆＝一次；下午只刷一次當下班');
  assert.deepEqual(day('09:30:00'), { clockIn: '09:30:00', clockOut: null, status: 'missing', punches: 1 }, '上午只刷一次當上班');
  assert.deepEqual(day('09:00:00', '09:00:40'), { clockIn: '09:00:00', clockOut: null, status: 'missing', punches: 1 }, '60 秒內的重複刷卡合併');
  assert.deepEqual(day('14:10:49', '14:17:09'), { clockIn: '14:10:49', clockOut: '14:17:09', status: 'normal', punches: 2 }, '相差 6 分鐘算上下班（超過 5 分鐘）');
  assert.equal(day('14:10:49', '14:13:09').status, 'missing', '相差不到 5 分鐘視為只刷一次');
  assert.deepEqual(aggregateDay(['2025-04-07 12:30:00'], { ...DEFAULT_RULES, splitHour: 13 }), { clockIn: '12:30:00', clockOut: null, status: 'missing', punches: 1 }, '分界鐘點可調');
});

test('通用匯入：請假、加班、已用結餘的欄位辨識與資料列解析', async () => {
  const G = await import('../genericImport.js');
  const XLSX = await import('xlsx');
  const book = (rows) => { const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(rows), 'x'); return XLSX.write(w, { type: 'buffer', bookType: 'xlsx' }); };
  assert.deepEqual(G.detectMappingFor('leave', [' 員 編 ', '姓名', '假 別', '開始日期', '結束日期', '天數', '事由', '狀態']),
    { employeeNo: '員編', name: '姓名', leaveType: '假別', startDate: '開始日期', endDate: '結束日期', days: '天數', reason: '事由', status: '狀態' });
  assert.deepEqual(G.detectMappingFor('overtime', ['工號', '日期', '開始時間', '結束時間', '補償方式', '日別']), { employeeNo: '工號', date: '日期', startTime: '開始時間', endTime: '結束時間', compensation: '補償方式', dayType: '日別' });
  assert.throws(() => G.kindOf('nope'), (e) => e.status === 404);

  // 請假：日期含時間、沒填結束日期＝同一天、跨日、壞資料
  const leave = G.readSheetFor('leave', book([['標題'], ['員編', '姓名', '假別', '開始日期', '開始時間', '結束時間', '天數', '時數'],
    ['A1', '範例甲', '事假', '2025/05/12', '09:00', '13:00', 0.5, ''], ['A1', '範例甲', '特休', '2025/05/05 09:00', '', '', '2 天', ''], ['A1', '範例甲', '', '2025/05/05', '', '', 1, ''], ['A1', '範例甲', '事假', '壞日期', '', '', 1, ''], ['', '', '事假', '2025/05/05', '', '', 1, '']]));
  const rl = G.parseRowsFor('leave', leave, G.detectMappingFor('leave', leave.headers));
  assert.deepEqual(rl.records.map((r) => [r.leaveType, r.startDate, r.endDate, r.startTime, r.endTime, r.days, r.hours]), [['事假', '2025-05-12', '2025-05-12', '09:00:00', '13:00:00', 0.5, null], ['特休', '2025-05-05', '2025-05-05', null, null, 2, null]]);
  assert.deepEqual(rl.invalid.map((r) => r.reason), ['沒有假別', '開始日期無法辨識', '沒有員編也沒有姓名']);

  // 加班：時數沒填就由時間算（跨午夜 +24h）、補休與假日的文字判斷
  const ot = G.readSheetFor('overtime', book([['員編', '日期', '開始時間', '結束時間', '時數', '補償方式', '日別'],
    ['A1', '2025/05/07', '18:30', '20:45', '', '加班費', '平日'], ['A1', '2025/05/10', '22:00', '01:00', '', '補休', '休息日'], ['A1', '2025/05/11', '09:00', '13:00', 3.5, '換補休', '國定假日']]));
  const ro = G.parseRowsFor('overtime', ot, G.detectMappingFor('overtime', ot.headers));
  assert.deepEqual(ro.records.map((r) => [r.hours, r.comp, r.onHoliday]), [[2.3, false, false], [3, true, true], [3.5, true, true]]);   // 2 小時 15 分四捨五入到 0.1 小時＝2.3

  // 已用／結餘
  const bal = G.readSheetFor('balance', book([['員編', '假別', '已用天數', '補休結餘', '應休畢期限', '年度'], ['A1', '特休', '3.5', '', '', ''], ['A1', '補休', '', 8, '2026/06/30', ''], ['A1', '事假', 2, '', '', '2024'], ['A1', '事假', '', '', '', ''], ['A1', '補休', '', 4, '壞', '']]));
  const rb = G.parseRowsFor('balance', bal, G.detectMappingFor('balance', bal.headers));
  assert.deepEqual(rb.records.map((r) => [r.leaveType, r.usedDays, r.grantHours, r.deadline, r.year]), [['特休', 3.5, null, null, null], ['補休', null, 8, '2026-06-30', null], ['事假', 2, null, null, 2024]]);
  assert.deepEqual(rb.invalid.map((r) => r.reason), ['沒有已用或結餘數字', '應休畢期限無法辨識']);
  assert.throws(() => G.readSheetFor('leave', book([['a', 'b'], [1, 2]])), (e) => e.status === 400);
  for (const k of ['leave', 'overtime', 'balance']) {
    const tpl = G.readSheetFor(k, G.buildGenericTemplate(k));
    assert.ok(G.parseRowsFor(k, tpl, G.detectMappingFor(k, tpl.headers)).records.length >= 2, `${k} 範本要能被自己辨識`);
  }
});

test('彈性工時：最晚上班時間算遲到、每天上足規定時數（扣午休）、工時不足不重複計遲到', async () => {
  const { evaluateDay } = await import('../graceRules.js');
  const flex = { earliest: '08:00', latest: '10:00', requiredMinutes: 480, breakMinutes: 90 };
  const ctx = (extra = {}) => ({ defaultGrace: 0, offsite: { officeKeywords: [], exempt: true, graceMinutes: 0 }, rules: [], flex, ...extra });
  const day = (clockIn, clockOut, extra = {}) => evaluateDay({ status: 'normal', shiftStart: '09:00', shiftEnd: '18:00', clockIn, clockOut, flexTime: true, ...extra }, ctx());
  const r = (d) => [d.lateMinutes, d.earlyMinutes];

  assert.deepEqual(r(day('08:00', '17:30')), [0, 0], '08:00 到、17:30 走：9.5 小時扣午休 90 分＝剛好 8 小時');
  assert.deepEqual(r(day('10:00', '19:30')), [0, 0], '最晚 10:00 到、19:30 走');
  assert.deepEqual(r(day('09:00', '18:30')), [0, 0]);
  assert.deepEqual(r(day('07:30', '17:00')), [0, 30], '比最早上班時間早到的 30 分不算工時：08:00 起算到 17:00 只有 7.5 小時');
  assert.deepEqual(r(day('07:30', '17:30')), [0, 0]);
  assert.deepEqual(r(day('09:50', '18:00')), [0, 80], '09:50 到、18:00 走，工時 6 小時 40 分，不足 80 分（固定班別會算遲到 50 分）');
  assert.deepEqual(r(day('10:30', '19:30')), [30, 0], '遲到 30 分，工時不足的 30 分就是遲到那 30 分，不重複計');
  assert.deepEqual(r(day('10:30', '19:00')), [30, 30], '遲到 30 分，另外還早走 30 分');
  assert.deepEqual(r(day('09:00', '13:00')), [0, 240], '不到 6 小時不扣午休：只上 4 小時，不足 240 分');
  assert.deepEqual(r(day('10:30', null)), [30, 0], '只有上班打卡：只判斷遲到');
  assert.deepEqual(r(day(null, '18:00')), [0, 0], '只有下班打卡：不判斷');

  // 工時不足的欄位與說明資料
  const d = day('09:50', '18:00');
  assert.deepEqual([d.flex, d.workedMinutes, d.requiredMinutes], [true, 400, 480]);

  // 寬限：遲到、不足都要超過寬限才算
  const g = evaluateDay({ status: 'normal', shiftStart: '09:00', shiftEnd: '18:00', clockIn: '10:10', clockOut: '19:40', flexTime: true }, ctx({ defaultGrace: 15 }));
  assert.deepEqual(r(g), [0, 0]);
  assert.deepEqual(r(evaluateDay({ status: 'normal', shiftStart: '09:00', shiftEnd: '18:00', clockIn: '10:30', clockOut: '19:40', flexTime: true }, ctx({ defaultGrace: 15 }))), [15, 0]);

  // 請假：整天請假不算；請假時段抵銷工時不足（請 14:00–17:00 三小時，15:00 就走）
  assert.deepEqual(r(day('09:00', '13:00', { leave: { full: true, minutes: 480, windows: [], offsetMinutes: 0 } })), [0, 0]);
  const withLeave = day('09:00', '15:00', { leave: { full: false, minutes: 180, windows: [{ start: '14:00', end: '17:00' }], offsetMinutes: 0 } });
  assert.deepEqual(r(withLeave), [0, 30], '應上 8 小時－請假 3 小時＝5 小時，實際 4.5 小時，不足 30 分');

  // 不適用的情形：沒有指定彈性、沒有班別（休息日出勤）、缺卡、免計、時薪彈性，都維持原本的判定
  assert.deepEqual(r(evaluateDay({ status: 'normal', shiftStart: '09:00', shiftEnd: '18:00', clockIn: '09:50', clockOut: '18:00', flexTime: false }, ctx())), [50, 0], '沒指定彈性＝固定班別判定，完全不變');
  assert.deepEqual(r(evaluateDay({ status: 'normal', shiftStart: '09:00', shiftEnd: '18:00', clockIn: '09:50', clockOut: '18:00' }, ctx())), [50, 0]);
  assert.deepEqual(r(day('11:00', '12:00', { shiftStart: null })), [0, 0], '沒有班別（排休日出勤）不判定');
  assert.deepEqual(r(day('11:00', '12:00', { status: 'missing' })), [0, 0]);
  assert.deepEqual(r(day('11:00', '12:00', { exempt: true })), [0, 0], '人資判定免計');
  assert.deepEqual(r(day('11:00', '12:00', { flexHourly: true })), [0, 0]);
  assert.deepEqual(r(evaluateDay({ status: 'normal', shiftStart: '09:00', shiftEnd: '18:00', clockIn: '09:50', clockOut: '18:00', flexTime: true }, { defaultGrace: 0, offsite: { officeKeywords: [], exempt: true, graceMinutes: 0 }, rules: [] })), [50, 0], '沒有載入彈性規則時退回固定班別');
});
