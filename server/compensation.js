// 薪資異動歷史（僅 admin/hr）。employees.monthlySalary 保留為「目前生效月薪」的快取，
// 特休／補休折現等既有功能直接讀它；真正的資料來源是 employee_compensation，
// 每次異動後（以及每天一次，處理「未來生效」的調薪）重新同步快取。

// 固定項目（存在薪資紀錄的 fixedItems，JSON）：
// kind＝add（加項）或 deduct（每月固定扣項，例如公司代付款）；includeInInsured＝計入投保薪資；
// includeInHourly＝計入時薪基礎（加班費、請假與遲到扣薪的「全薪」）；taxable＝應稅（免稅項目例如伙食費，供申報薪資用）
const normalizeItem = (i) => {
  const deduct = i.kind === 'deduct';
  return {
    name: String(i.name), amount: Number(i.amount), kind: deduct ? 'deduct' : 'add',
    includeInInsured: !deduct && i.includeInInsured !== false, includeInHourly: !deduct && i.includeInHourly === true, taxable: i.taxable !== false,
  };
};
export function parseFixedItems(raw) {
  if (!raw) return [];
  try {
    const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(list) ? list.map(normalizeItem) : [];
  } catch { return []; }
}

// 加項合計，以及其中計入投保薪資、計入時薪基礎的部分；每月固定扣項另計
export function fixedTotals(raw) {
  const items = parseFixedItems(raw);
  const adds = items.filter((i) => i.kind === 'add');
  const sum = (list) => list.reduce((t, i) => t + i.amount, 0);
  return {
    items, total: sum(adds), taxable: sum(adds.filter((i) => i.taxable)), insured: sum(adds.filter((i) => i.includeInInsured)),
    hourly: sum(adds.filter((i) => i.includeInHourly)), deduct: sum(items.filter((i) => i.kind === 'deduct')),
  };
}

// 把員工的 employees.monthlySalary 同步成「生效日 <= 今天」的最新一筆；
// 沒傳 employeeId 就同步全部。所有紀錄都還沒生效時不動快取
export async function syncCurrentSalary(pool, employeeId = null) {
  const where = employeeId ? 'AND e.employeeId = ?' : '';
  await pool.execute(
    `UPDATE employees e
     JOIN employee_compensation c ON c.employeeId = e.employeeId
       AND c.effectiveDate = (
         SELECT MAX(c2.effectiveDate) FROM employee_compensation c2
         WHERE c2.employeeId = e.employeeId AND c2.effectiveDate <= CURDATE()
       )
     SET e.monthlySalary = c.monthlySalary
     WHERE 1 = 1 ${where}`,
    employeeId ? [employeeId] : []
  );
}

// 由「員工編輯表單／新增員工」修改月薪時使用：在指定生效日建立（或更新）一筆紀錄。
// 新建時沿用前一筆的投保薪資與眷屬等欄位，避免單純調薪就把投保資料清空
export async function recordSalaryChange(pool, employeeId, monthlySalary, effectiveDate, changedBy, note) {
  const [existing] = await pool.execute(
    'SELECT id FROM employee_compensation WHERE employeeId = ? AND effectiveDate = ?',
    [employeeId, effectiveDate]
  );
  if (existing[0]) {
    await pool.execute(
      'UPDATE employee_compensation SET monthlySalary = ?, changedBy = ? WHERE id = ?',
      [monthlySalary, changedBy, existing[0].id]
    );
  } else {
    const [prev] = await pool.execute(
      `SELECT laborInsuredSalary, healthInsuredSalary, pensionWage, voluntaryPensionRate, healthDependents, fixedItems, mealExempt, payType, hourlyRate, hourlyMode, hourlyBreakMinutes
       FROM employee_compensation WHERE employeeId = ? AND effectiveDate < ? ORDER BY effectiveDate DESC LIMIT 1`,
      [employeeId, effectiveDate]
    );
    const p = prev[0] || {};
    await pool.execute(
      `INSERT INTO employee_compensation
        (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage,
         voluntaryPensionRate, healthDependents, fixedItems, mealExempt, payType, hourlyRate, hourlyMode, hourlyBreakMinutes, notes, changedBy)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [employeeId, effectiveDate, monthlySalary, p.laborInsuredSalary ?? null, p.healthInsuredSalary ?? null,
        p.pensionWage ?? null, p.voluntaryPensionRate ?? null, p.healthDependents ?? null, p.fixedItems ?? null, p.mealExempt ?? null, p.payType ?? 'monthly', p.hourlyRate ?? null, p.hourlyMode ?? 'flex', p.hourlyBreakMinutes ?? 0, note || null, changedBy]
    );
  }
  await syncCurrentSalary(pool, employeeId);
}

const toNumberOrNull = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

// 驗證並整理表單欄位；回傳 { error } 或 { values }。
// 時薪制：monthlySalary 存「時薪 × 每月天數 × 每日工時」當參考值（特休折現等舊功能讀它），實際月薪由每月工時決定
export function parseCompensation(body, settings = { daysPerMonth: 30, hoursPerDay: 8 }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.effectiveDate || ''))) return { error: '請填寫生效日（YYYY-MM-DD）' };
  const hourly = body.payType === 'hourly';
  let hourlyRate = null;
  let monthlySalary = Number(body.monthlySalary);
  if (hourly) {
    hourlyRate = Number(body.hourlyRate);
    if (!Number.isFinite(hourlyRate) || hourlyRate <= 0 || hourlyRate > 100000 || Math.round(hourlyRate * 100) !== hourlyRate * 100) return { error: '時薪必須是大於 0 的數字（最多兩位小數）' };
    monthlySalary = Math.round(hourlyRate * settings.daysPerMonth * settings.hoursPerDay);
  } else if (!Number.isInteger(monthlySalary) || monthlySalary <= 0) return { error: '月薪必須是大於 0 的整數' };

  const fields = {};
  for (const key of ['laborInsuredSalary', 'healthInsuredSalary', 'pensionWage']) {
    const n = toNumberOrNull(body[key]);
    if (n !== null && (!Number.isInteger(n) || n < 0)) return { error: '投保薪資與提繳工資必須是 0 以上的整數' };
    fields[key] = n;
  }
  const rate = toNumberOrNull(body.voluntaryPensionRate);
  if (rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 6)) return { error: '自願提繳率必須介於 0 到 6（%）' };
  const dependents = toNumberOrNull(body.healthDependents);
  if (dependents !== null && (!Number.isInteger(dependents) || dependents < 0 || dependents > 20)) return { error: '健保眷屬人數必須是 0 以上的整數' };

  const hourlyMode = body.hourlyMode === 'shift' ? 'shift' : 'flex';
  const rawBreak = body.hourlyBreakMinutes === undefined || body.hourlyBreakMinutes === null || body.hourlyBreakMinutes === '' ? (hourlyMode === 'shift' ? 60 : 0) : Number(body.hourlyBreakMinutes);
  if (!Number.isInteger(rawBreak) || rawBreak < 0 || rawBreak > 180) return { error: '休息扣除分鐘必須是 0 到 180 的整數' };
  const hourlyBreakMinutes = hourly ? rawBreak : 0;
  const mealExempt = hourly ? null : toNumberOrNull(body.mealExempt);
  if (mealExempt !== null && (!Number.isInteger(mealExempt) || mealExempt < 0)) return { error: '免稅伙食費必須是 0 以上的整數' };
  if (mealExempt !== null && mealExempt > monthlySalary) return { error: '免稅伙食費不能大於月薪' };
  const rawItems = body.fixedItems ?? [];
  if (!Array.isArray(rawItems) || rawItems.length > 20) return { error: '固定津貼項目格式不正確（最多 20 項）' };
  const items = [];
  for (const i of rawItems) {
    const name = String(i?.name ?? '').trim();
    const amount = Number(i?.amount);
    if (!name || name.length > 50) return { error: '固定津貼項目要填名稱（50 字內）' };
    if (!Number.isInteger(amount) || amount <= 0) return { error: '固定津貼的金額必須是大於 0 的整數' };
    items.push(normalizeItem({ ...i, name, amount }));
  }
  return {
    values: {
      effectiveDate: body.effectiveDate, monthlySalary, ...fields,
      voluntaryPensionRate: rate, healthDependents: dependents, notes: body.notes || null,
      fixedItems: items.length > 0 ? JSON.stringify(items) : null, mealExempt,
      payType: hourly ? 'hourly' : 'monthly', hourlyRate,
      hourlyMode, hourlyBreakMinutes,
    },
  };
}
