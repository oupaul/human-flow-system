// 月結檢查：薪資試算送審、鎖定前，把還沒處理或可能出錯的事一次列出來（只提示、不阻擋）。
// 每一項回傳 { key, level: 'error'|'warn'|'info'|'ok', count, details: string[], link }；說明文字由前端依 key 翻譯。
import { payPeriodFor, getSettings } from './payrollVariable.js';
import { loadRatesForMonth } from './payroll.js';
import { listMonth, keysOverlapping, confirmRange } from './attendanceConfirm.js';
import { getOfficialPending } from './officialUpdates.js';
import { backupSummary } from './backupHealth.js';
import { GROUPS as RATE_GROUPS } from './rateSync.js';
import { SOURCES as BRACKET_SOURCES } from './bracketSync.js';

const day = (v) => String(v).slice(0, 10);
const md = (v) => day(v).slice(5);
const monthRange = (month) => {
  const [y, m] = month.split('-').map(Number);
  return { start: `${month}-01`, end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
};
const todayStr = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const prevMonthOf = (month) => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const LIMIT = 15;
const item = (key, level, count, details = [], link = null, extra = {}) => ({ key, level: count === 0 && level !== 'info' ? 'ok' : level, count, details: details.slice(0, LIMIT), more: Math.max(0, details.length - LIMIT), link, ...extra });

export async function payrollChecklist(pool, month) {
  const settings = await getSettings(pool);
  const period = payPeriodFor(month, settings.cutoffDay);
  const cal = monthRange(month);
  const items = [];

  // 試算快照狀態
  const [[snap]] = await pool.execute('SELECT id, status, generatedAt, periodStart, periodEnd FROM payroll_snapshots WHERE month = ?', [month]);
  items.push({ key: 'snapshot', level: snap ? 'info' : 'warn', count: snap ? 1 : 0, details: [], more: 0, link: null, status: snap?.status ?? null, generatedAt: snap?.generatedAt ?? null });

  // 費率：缺少的必要費率會讓試算無法產生
  const { missing, effective } = await loadRatesForMonth(pool, month);
  items.push(item('rates', 'error', missing.length, missing, null));

  // 費率與級距是不是最新的：官方有新版本還沒匯入；或這一年的官方版本還沒確認過（沒匯入新版本時系統照用舊的，不會報錯）
  const official = await getOfficialPending(pool);
  const versionDetails = [
    ...official.rates.map((r) => `${RATE_GROUPS[r.id]?.label ?? r.id}：官方新版本（生效日 ${r.effectiveDate}）還沒匯入`),
    ...official.brackets.map((b) => `${BRACKET_SOURCES[b.id]?.label ?? b.id}：官方新版本（生效日 ${b.effectiveDate}）還沒匯入`),
  ];
  const year = month.slice(0, 4);
  const [[{ latestBracket }]] = await pool.execute('SELECT MAX(effectiveDate) AS latestBracket FROM insurance_brackets WHERE effectiveDate <= ?', [monthRange(month).end]);
  const latest = [...Object.values(effective).map(day), latestBracket ? day(latestBracket) : null].filter(Boolean).sort();
  const oldest = latest[0];
  const checkedThisYear = (official.ratesCheckedAt ?? '') >= `${year}-01-01` && (official.bracketsCheckedAt ?? '') >= `${year}-01-01`;
  if (versionDetails.length === 0 && oldest && oldest < `${year}-01-01` && !checkedThisYear) versionDetails.push(`目前使用 ${oldest} 生效的費率與級距，還沒確認 ${year} 年的官方版本`);
  items.push(item('ratesVersion', 'warn', versionDetails.length, versionDetails, '/payroll?tab=rates'));

  // 備份：月結前確認資料庫有每天備份（超過 36 小時沒成功、或備份服務沒在跑就提示）
  const backup = await backupSummary(pool).catch(() => null);
  const reasons = { workerDown: '備份服務沒有在執行', neverBacked: '還沒有任何成功的備份紀錄', stale: `已超過 ${backup?.hoursSinceSuccess ?? ''} 小時沒有成功備份（最近一次：${backup?.lastSuccessAt ?? '無'}）`, uploadFailed: '最近兩天上傳到 NAS 都失敗' };
  items.push(item('backup', 'warn', backup ? backup.problems.length : 0, (backup?.problems ?? []).map((k) => reasons[k]), '/settings'));

  // 門禁匯入：來源是門禁的在職員工，計薪區間內一筆考勤也沒有（可能忘了匯入，或對不上員工）
  const [doorNone] = await pool.execute(
    `SELECT e.employeeId, e.name FROM employees e
     WHERE e.attendanceSource = 'door' AND e.active = TRUE AND e.excludeFromPayroll = FALSE AND e.joinDate <= ?
       AND NOT EXISTS (SELECT 1 FROM attendance_records a WHERE a.employeeId = e.employeeId AND a.date BETWEEN ? AND ?) ORDER BY e.employeeId`, [period.end, period.start, period.end]);
  items.push(item('doorCoverage', 'warn', doorNone.length, doorNone.map((r) => `${r.name}（${r.employeeId}）`), '/imports'));

  // 沒有薪資紀錄的員工（不含已標記不列入薪資計算者）
  const [noComp] = await pool.execute(
    `SELECT e.employeeId, e.name FROM employees e
     WHERE e.joinDate <= ? AND (e.active = TRUE OR (e.terminationDate IS NOT NULL AND e.terminationDate >= ?)) AND e.excludeFromPayroll = FALSE
       AND NOT EXISTS (SELECT 1 FROM employee_compensation c WHERE c.employeeId = e.employeeId AND c.effectiveDate <= ?)`, [cal.end, cal.start, cal.end]);
  items.push(item('missingCompensation', 'error', noComp.length, noComp.map((r) => `${r.name}（${r.employeeId}）`), '/employees', { ids: noComp.slice(0, LIMIT).map((r) => r.employeeId) }));

  // 計薪區間內還在待審的請假、加班（核准後金額會變）
  const [pendingLeave] = await pool.execute(
    `SELECT e.name, lt.name AS type, la.startDate, la.endDate FROM leave_applications la JOIN employees e ON e.employeeId = la.employeeId JOIN leave_types lt ON lt.id = la.leaveTypeId
     WHERE la.status = 'pending' AND la.startDate <= ? AND la.endDate >= ? AND e.excludeFromPayroll = FALSE ORDER BY la.startDate`, [period.end, period.start]);
  items.push(item('pendingLeave', 'warn', pendingLeave.length, pendingLeave.map((r) => `${r.name} ${r.type} ${md(r.startDate)}${day(r.startDate) === day(r.endDate) ? '' : `～${md(r.endDate)}`}`), '/leave-management'));
  const [pendingOt] = await pool.execute(
    `SELECT e.name, o.date, o.hours FROM overtime_applications o JOIN employees e ON e.employeeId = o.employeeId
     WHERE o.status = 'pending' AND o.date BETWEEN ? AND ? AND e.excludeFromPayroll = FALSE ORDER BY o.date`, [period.start, period.end]);
  items.push(item('pendingOvertime', 'warn', pendingOt.length, pendingOt.map((r) => `${r.name} ${md(r.date)} ${Number(r.hours)} 小時`), '/leave-management'));

  // 考勤確認：計薪區間涵蓋的兩個日曆月（已結束的才檢查）；待處理的更正申請、請假與打卡不一致一併統計
  const today = todayStr();
  const unconfirmed = [];
  const unreviewed = [];
  let pendingCorrections = 0;
  let mismatchDays = 0;
  const confirmDetails = [];
  // 計薪區間涵蓋的確認期間（日曆月基準＝區間跨到的兩個日曆月；計薪區間基準＝這一期本身，區間一結束就能檢查）
  for (const m of await keysOverlapping(pool, period.start, period.end)) {
    if ((await confirmRange(pool, m)).to >= today) continue; // 還沒結束的期間不能確認
    const list = await listMonth(pool, m);
    for (const r of list.rows) {
      if (r.status === 'open' && r.abnormalDays > 0) unconfirmed.push(`${r.employeeName}（${m.slice(5)} 月，${r.abnormalDays} 天異常）`);
      else if (r.status === 'confirmed') unreviewed.push(`${r.employeeName}（${m.slice(5)} 月）`);
      else if (r.status === 'open') confirmDetails.push(r);
      pendingCorrections += r.pendingCorrections;
      mismatchDays += r.mismatchDays;
    }
  }
  items.push(item('attendanceUnconfirmed', 'warn', unconfirmed.length, unconfirmed, '/attendance-review'));
  items.push(item('attendanceUnreviewed', 'warn', unreviewed.length, unreviewed, '/attendance-review'));
  items.push(item('pendingCorrections', 'warn', pendingCorrections, [], '/attendance-review'));
  items.push(item('mismatch', 'info', mismatchDays, [], '/attendance-review'));

  // 福利提醒：到期還沒標記發放的
  const [holidayDue] = await pool.execute(`SELECT hr.name FROM holiday_benefit_records r JOIN holiday_benefit_rules hr ON hr.id = r.ruleId WHERE r.status IN ('pending', 'notified') AND r.eventDate <= ?`, [cal.end]);
  const [seniorityDue] = await pool.execute(
    `SELECT sr.name, e.name AS employeeName FROM seniority_benefit_records r JOIN seniority_benefit_rules sr ON sr.id = r.ruleId LEFT JOIN employees e ON e.employeeId = r.employeeId WHERE r.status IN ('pending', 'notified') AND r.eligibleDate <= ?`, [cal.end]);
  items.push(item('benefitsDue', 'warn', holidayDue.length + seniorityDue.length, [...holidayDue.map((r) => r.name), ...seniorityDue.map((r) => `${r.name}（${r.employeeName ?? ''}）`)], '/seniority-benefits'));

  // 到職、離職當月（金額已按天數折算，請人工看一眼）
  const [moves] = await pool.execute(
    `SELECT name, joinDate, terminationDate FROM employees WHERE excludeFromPayroll = FALSE AND ((joinDate BETWEEN ? AND ?) OR (terminationDate BETWEEN ? AND ?))`, [cal.start, cal.end, cal.start, cal.end]);
  items.push(item('movers', 'info', moves.length, moves.map((r) => `${r.name} ${day(r.joinDate) >= cal.start && day(r.joinDate) <= cal.end ? `${md(r.joinDate)} 到職` : `${md(r.terminationDate)} 離職`}`), '/employees'));

  // 以下依已產生的試算判斷
  if (snap) {
    const [rows] = await pool.execute('SELECT employeeId, employeeName, warnings, variableDetail FROM payroll_snapshot_items WHERE snapshotId = ?', [snap.id]);
    // 試算警示
    const warned = rows.filter((r) => r.warnings && !/^排班制：日別與津貼依個人排班判斷$/.test(r.warnings));
    items.push(item('snapshotWarnings', 'warn', warned.length, warned.map((r) => `${r.employeeName}：${String(r.warnings).replace(/排班制：日別與津貼依個人排班判斷；?/, '')}`), null, { ids: warned.slice(0, LIMIT).map((r) => r.employeeId) }));
    // 遲到超過 2 小時的日子
    const bigLate = [];
    for (const r of rows) {
      try { for (const d of JSON.parse(r.variableDetail ?? 'null')?.late?.days ?? []) if (d.minutes > 120) bigLate.push(`${r.employeeName} ${md(d.date)} 遲到 ${d.minutes} 分`); } catch { /* 明細壞掉就略過 */ }
    }
    items.push(item('bigLate', 'warn', bigLate.length, bigLate, '/attendance-review'));
    // 草稿產生後資料又有變動：建議重新計算
    if (snap.status === 'draft' && snap.generatedAt) {
      const since = snap.generatedAt;
      const probes = [
        ['請假', `SELECT COUNT(*) n FROM leave_applications WHERE status = 'approved' AND startDate <= ? AND endDate >= ? AND updated_at > ?`, [period.end, period.start, since]],
        ['加班', `SELECT COUNT(*) n FROM overtime_applications WHERE status = 'approved' AND date BETWEEN ? AND ? AND updated_at > ?`, [period.start, period.end, since]],
        ['考勤', `SELECT COUNT(*) n FROM attendance_records WHERE date BETWEEN ? AND ? AND updated_at > ?`, [cal.start < period.start ? cal.start : period.start, cal.end > period.end ? cal.end : period.end, since]],
        ['班表', `SELECT COUNT(*) n FROM work_schedules WHERE date BETWEEN ? AND ? AND updated_at > ?`, [cal.start < period.start ? cal.start : period.start, cal.end > period.end ? cal.end : period.end, since]],
        ['薪資紀錄', `SELECT COUNT(*) n FROM employee_compensation WHERE updated_at > ?`, [since]],
        ['加扣項與工時', `SELECT (SELECT COUNT(*) FROM payroll_adjustments WHERE month = ? AND updated_at > ?) + (SELECT COUNT(*) FROM payroll_work_hours WHERE month = ? AND updated_at > ?) + (SELECT COUNT(*) FROM payroll_late_overrides WHERE month = ? AND updated_at > ?) AS n`, [month, since, month, since, month, since]],
        ['費率與津貼規則', `SELECT (SELECT COUNT(*) FROM insurance_rates WHERE updated_at > ?) + (SELECT COUNT(*) FROM shift_allowance_rules WHERE updated_at > ?) AS n`, [since, since]],
      ];
      const changed = [];
      for (const [label, sql, params] of probes) {
        const [[r]] = await pool.execute(sql, params);
        if (Number(r.n) > 0) changed.push(`${label} ${Number(r.n)} 筆`);
      }
      items.push(item('staleDraft', 'warn', changed.length, changed, null));
    }
  }

  const order = { error: 0, warn: 1, info: 2, ok: 3 };
  items.sort((a, b) => order[a.level] - order[b.level]);
  return { month, period, today, errors: items.filter((i) => i.level === 'error').length, warnings: items.filter((i) => i.level === 'warn').length, items };
}
