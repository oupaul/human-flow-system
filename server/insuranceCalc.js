import { fixedTotals } from './compensation.js';
// 勞保／健保／勞退的月試算（純函式，不碰資料庫，方便驗證）。
// 費率與負擔比例一律由 HR 在系統內匯入（insurance_rates），這裡不內建任何數字；
// 缺少任何必要項目時由呼叫端報錯，絕不用預設值代替——這是金額，寧可不算也不要算錯。
// 試算值僅供參考，實際金額以勞保局、健保署的繳款單為準。

export const RATE_KEYS = {
  laborRate: '勞保費率（普通事故＋就業保險合計，%）',
  laborEmploymentRate: '勞保 就業保險費率（%，其中一部分；有填就會把普通事故與就業保險分開四捨五入，金額與勞保局繳款單一致）',
  laborEmployeeShare: '勞保 勞工負擔比例（%）',
  laborEmployerShare: '勞保 雇主負擔比例（%）',
  laborEmployerOnlyRate: '勞保 雇主全額負擔費率（職災保險、工資墊償基金等合計，%；沒有請填 0）',
  healthRate: '健保費率（%）',
  healthEmployeeShare: '健保 被保險人負擔比例（%）',
  healthEmployerShare: '健保 雇主負擔比例（%）',
  healthAvgDependents: '健保 平均眷屬人數（雇主負擔用，政府公告）',
  healthDependentCap: '健保 眷屬計費人數上限',
  pensionEmployerRate: '勞退 雇主提繳率（%）',
};

export const BRACKET_TYPES = ['labor', 'health', 'pension'];
// 勞保「部分工時」勞工專用的較低級距（低於基本工資者適用），官方級距表的全時級距從基本工資起算，不含這兩級；時薪人員填這兩級不算異常
export const PART_TIME_LABOR_TIERS = [11100, 12540];
// 選填：沒有也能試算（退回合併費率一次進位）；有填才會精確到元
export const OPTIONAL_RATE_KEYS = ['laborEmploymentRate'];

const round = (n) => Math.round(n);

// 在級距清單（升冪）中找「大於等於月薪的最小級距」；月薪超過最高級距時取最高級距
export function suggestBracket(salary, amounts) {
  if (!amounts || amounts.length === 0 || !salary) return null;
  return amounts.find((a) => a >= salary) ?? amounts[amounts.length - 1];
}

// comp：該月適用的薪資紀錄（employee_compensation 一列，可為 null）
// rates：{ rateKey: number }；brackets：{ labor: number[], health: number[], pension: number[] }（可為空）
export function calculateItem(comp, rates, brackets = {}, options = {}) {
  const warnings = [];
  const fixed = fixedTotals(comp?.fixedItems);
  const item = {
    monthlySalary: comp?.monthlySalary ?? null,
    fixedAllowance: fixed.items.some((i) => i.kind === 'add') ? fixed.total : null,
    fixedLines: fixed.items,
    hourlyBase: comp ? comp.monthlySalary + fixed.hourly : null,
    recurringDeduct: fixed.deduct,
    mealExempt: comp?.mealExempt === null || comp?.mealExempt === undefined ? null : Number(comp.mealExempt),
    fixedTaxable: fixed.items.some((i) => i.kind === 'add') ? fixed.taxable : null,
    laborInsured: comp?.laborInsuredSalary ?? null,
    healthInsured: comp?.healthInsuredSalary ?? null,
    pensionWage: comp?.pensionWage ?? null,
    voluntaryPensionRate: comp?.voluntaryPensionRate ?? null,
    healthDependents: comp?.healthDependents ?? null,
    laborEmployee: null, laborEmployer: null,
    healthEmployee: null, healthEmployer: null,
    pensionEmployer: null, pensionEmployee: null,
    warnings,
  };

  if (!comp) {
    warnings.push('找不到該月適用的薪資紀錄');
    return item;
  }

  // 勞保：員工與雇主各依負擔比例，雇主另加全額負擔的費率。
  // 勞保局的繳款金額是普通事故、就業保險「分別」四捨五入後相加；有設定就業保險費率就照這個算，沒有就用合併費率一次進位
  if (comp.laborInsuredSalary) {
    const s = comp.laborInsuredSalary;
    const employmentRate = rates.laborEmploymentRate;
    const parts = Number.isFinite(employmentRate) ? [rates.laborRate - employmentRate, employmentRate] : [rates.laborRate];
    // 當月加保不滿整月：保費「先乘上日數比例、再各險種分別四捨五入」（與勞保局算法一致），不是整月金額算好再折算
    const f = options.laborFactor ?? 1;
    const share = (percent) => parts.reduce((sum, rate) => sum + round(s * rate / 100 * percent / 100 * f), 0);
    item.laborEmployee = share(rates.laborEmployeeShare);
    item.laborEmployer = share(rates.laborEmployerShare) + round(s * rates.laborEmployerOnlyRate / 100 * f);
    item.laborProrated = f !== 1;
  } else warnings.push('未填勞保投保薪資，勞保未試算');

  // 健保：員工 = 本人＋眷屬（最多計上限人數）；雇主 = 乘上（1＋平均眷屬數）
  if (comp.healthInsuredSalary) {
    const base = comp.healthInsuredSalary * rates.healthRate / 100;
    const charged = Math.min(comp.healthDependents ?? 0, rates.healthDependentCap);
    // 健保署是「每人保費先四捨五入成整數，再乘以人數（本人＋眷屬）」，不是合計後才四捨五入（50,600、本人＋2 眷屬：785×3＝2,355，而不是 2,353.5→2,354）
    item.healthEmployee = round(base * rates.healthEmployeeShare / 100) * (1 + charged);
    item.healthEmployer = round(base * rates.healthEmployerShare / 100 * (1 + rates.healthAvgDependents));
  } else if (comp.payType !== 'hourly') warnings.push('未填健保投保薪資，健保未試算'); // 時薪人員不一定要投保健保，沒填就是沒加保

  // 勞退：雇主強制提繳；員工自願提繳依自提率
  if (comp.pensionWage) {
    item.pensionEmployer = round(comp.pensionWage * rates.pensionEmployerRate / 100);
    item.pensionEmployee = round(comp.pensionWage * (comp.voluntaryPensionRate ?? 0) / 100);
  } else warnings.push('未填勞退提繳工資，勞退未試算');

  // 與級距表核對：不在級距內、或低於「大於等於月薪的最小級距」時提示（不影響試算）
  const checks = [
    ['勞保投保薪資', comp.laborInsuredSalary, brackets.labor],
    ['健保投保薪資', comp.healthInsuredSalary, brackets.health],
    ['勞退提繳工資', comp.pensionWage, brackets.pension],
  ];
  for (const [label, value, amounts] of checks) {
    if (!value || !amounts || amounts.length === 0) continue;
    const partTimeTier = comp.payType === 'hourly' && label === '勞保投保薪資' && PART_TIME_LABOR_TIERS.includes(value);
    if (!amounts.includes(value) && !partTimeTier) warnings.push(`${label} ${value} 不在級距表內`);
    if (comp.payType === 'hourly') continue; // 時薪人員的投保金額由 HR 依實際約定填寫，不與參考月薪比較
    const base = comp.monthlySalary + fixed.insured; // 月薪＋計入投保的固定津貼
    const suggested = suggestBracket(base, amounts);
    if (suggested && value < suggested) warnings.push(`${label} ${value} 低於${fixed.insured > 0 ? '月薪加固定津貼' : '月薪'} ${base} 對應的級距 ${suggested}`);
  }
  return item;
}

export function sumItems(items) {
  const sum = (key) => items.reduce((total, i) => total + (i[key] ?? 0), 0);
  const employee = sum('laborEmployee') + sum('healthEmployee') + sum('pensionEmployee');
  const employer = sum('laborEmployer') + sum('healthEmployer') + sum('pensionEmployer');
  return { salary: sum('monthlySalary'), employee, employer, totalCost: sum('monthlySalary') + employer };
}
