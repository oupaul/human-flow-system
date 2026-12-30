// 績效獎金（季獎金）：獎金池 × 個人績效評比的比例 ＋ 額外獎勵，核定後隨「發放月份」的薪資發放。
//   * 公司規則：每季一個獎金池，依績效評比按貢獻比例分配；特殊表現可另加額外獎勵；Q1→8 月、Q2→11 月、Q3→次年 2 月、Q4→次年 5 月隨薪資發放
//   * 評比通常是績效評比系統匯出的「獎金分配比例(%)」（用通用匯入的「績效獎金」類型匯入），也可以手動填；只看彼此的比值，所以分數、權重都能用
//   * 分配金額取整數，用「最大餘數法」讓合計剛好等於獎金池，不會多一塊少一塊
//   * 只有「在職」的人發：已離職、不列入薪資計算、或手動設為不發的，比例預設重新分配給其他人（可關閉＝保留不發）
//   * 核定：凍結每人金額，寫入發放月份的薪資加項（名稱「2026 Q3 績效獎金」）；發放月份薪資已鎖定或送審就不能核定／取消核定
import { logAudit } from './auditLog.js';
import { sendPersonal } from './notifications.js';
import { getReviewSettings } from './payrollReview.js';

const MANAGE = ['admin', 'hr'];
// 核定時寫進薪資加項的備註前綴：薪資單靠它把獎金單獨顯示
export const BONUS_NOTE_PREFIX = '績效獎金表';
class BonusError extends Error { constructor(status, message) { super(message); this.status = status; } }
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m ?? ''));

// 預設發放月份：Q1→當年 8 月、Q2→當年 11 月、Q3→次年 2 月、Q4→次年 5 月
export function defaultPayoutMonth(year, quarter) {
  const map = { 1: [0, 8], 2: [0, 11], 3: [1, 2], 4: [1, 5] };
  const [plus, month] = map[quarter];
  return `${year + plus}-${String(month).padStart(2, '0')}`;
}
export const bonusName = (sheet) => `${sheet.year} Q${sheet.quarter} 績效獎金`;

// 最大餘數法：把 total（整數）依 weights 分成整數，合計剛好等於 total
export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0) || !(total > 0)) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((v, i) => ({ i, frac: v - Math.floor(v), w: weights[i] })).sort((a, b) => b.frac - a.frac || b.w - a.w || a.i - b.i);
  for (let k = 0; left > 0 && k < order.length; k += 1, left -= 1) out[order[k].i] += 1;
  return out;
}

// 試算：rows 要含 employeeActive、noPayroll（員工狀態）；回傳每列的 eligible／reason／baseAmount／finalAmount 與合計
export function calculate(sheet, rows) {
  const pool = Number(sheet.poolAmount);
  const withState = rows.map((r) => {
    const ratio = r.ratio === null || r.ratio === undefined ? 0 : Number(r.ratio);
    let reason = null;
    if (r.excluded) reason = 'excluded';
    else if (!r.employeeActive) reason = 'left';
    else if (r.noPayroll) reason = 'noPayroll';
    else if (!(ratio > 0)) reason = 'noRatio';
    return { ...r, ratio: r.ratio === null || r.ratio === undefined ? null : Number(r.ratio), reason, eligible: reason === null };
  });
  const paid = withState.filter((r) => r.eligible);
  const denomRows = sheet.redistribute ? paid : withState.filter((r) => Number(r.ratio ?? 0) > 0);
  const denom = denomRows.reduce((s, r) => s + Number(r.ratio ?? 0), 0);
  // 不重新分配時，沒發的人的比例對應的金額保留（不發）：先算每個有比例的人的份額，只取有發的
  const bases = new Map();
  const targets = sheet.redistribute ? paid : withState.filter((r) => Number(r.ratio ?? 0) > 0);   // 不重新分配：所有有比例的人都先分一份，沒發的那份保留
  const shares = allocate(pool, targets.map((p) => p.ratio));
  targets.forEach((r, i) => bases.set(r.employeeId, shares[i]));
  const rowsOut = withState.map((r) => {
    const base = r.eligible ? (bases.get(r.employeeId) ?? 0) : 0;
    const extra = r.excluded ? 0 : Number(r.extraAmount ?? 0);
    const extraPaid = r.eligible || (r.employeeActive && !r.noPayroll && !r.excluded) ? extra : 0;   // 額外獎勵只要人還在職、沒被設為不發就照給（即使沒有評比）
    return { ...r, share: denom > 0 && Number(r.ratio ?? 0) > 0 ? Number(r.ratio) / denom : 0, baseAmount: base, finalAmount: base + extraPaid };
  });
  const baseTotal = rowsOut.reduce((s, r) => s + r.baseAmount, 0);
  const extraTotal = rowsOut.reduce((s, r) => s + (r.finalAmount - r.baseAmount), 0);
  return { rows: rowsOut, totals: { pool, baseTotal, extraTotal, total: baseTotal + extraTotal, unallocated: pool - baseTotal, ratioSum: denom, paidCount: rowsOut.filter((r) => r.finalAmount > 0).length } };
}

const SELECT_ROWS = `SELECT b.id, b.employeeId, b.ratio, b.extraAmount, b.extraNote, b.excluded, b.excludeReason, b.baseAmount AS frozenBase, b.finalAmount AS frozenFinal,
    e.name AS employeeName, e.department, e.active AS employeeActive, e.excludeFromPayroll AS noPayroll
  FROM bonus_rows b JOIN employees e ON e.employeeId = b.employeeId`;
const shapeRow = (r) => ({ ...r, excluded: !!r.excluded, employeeActive: !!r.employeeActive, noPayroll: !!r.noPayroll, extraAmount: Number(r.extraAmount) });

export async function loadSheet(pool, id) {
  const [[sheet]] = await pool.execute('SELECT * FROM bonus_sheets WHERE id = ?', [id]);
  if (!sheet) throw new BonusError(404, '找不到這張獎金表');
  const s = { ...sheet, poolAmount: Number(sheet.poolAmount), redistribute: !!sheet.redistribute };
  const [rows] = await pool.execute(`${SELECT_ROWS} WHERE b.sheetId = ? ORDER BY b.ratio DESC, b.employeeId`, [id]);
  const shaped = rows.map(shapeRow);
  const calc = calculate(s, shaped);
  if (s.status === 'approved') {
    // 核定後用凍結的金額（之後員工離職或改資料都不影響已核定的結果）
    calc.rows = calc.rows.map((r) => ({ ...r, baseAmount: Number(r.frozenBase ?? 0), finalAmount: Number(r.frozenFinal ?? 0) }));
    const baseTotal = calc.rows.reduce((t, r) => t + r.baseAmount, 0); const total = calc.rows.reduce((t, r) => t + r.finalAmount, 0);
    calc.totals = { ...calc.totals, baseTotal, extraTotal: total - baseTotal, total, unallocated: s.poolAmount - baseTotal, paidCount: calc.rows.filter((r) => r.finalAmount > 0).length };
  }
  return { sheet: { ...s, name: bonusName(s) }, rows: calc.rows.map(({ frozenBase, frozenFinal, ...r }) => r), totals: calc.totals };
}

async function assertPayoutEditable(pool, month) {
  const [[snap]] = await pool.execute('SELECT status FROM payroll_snapshots WHERE month = ?', [month]);
  if (snap?.status === 'locked') throw new BonusError(409, `${month} 的薪資已鎖定，不能核定或取消核定；請先由管理者解除鎖定`);
  if (snap?.status === 'pending_review') throw new BonusError(409, `${month} 的薪資已送審，請先退回再處理`);
}

export function registerBonusRoutes(api, { pool, requireRole }) {
  const manage = requireRole(...MANAGE);
  const fail = (res, error, fallback) => {
    if (error instanceof BonusError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };
  const draftSheet = async (id) => {
    const [[sheet]] = await pool.execute('SELECT * FROM bonus_sheets WHERE id = ?', [id]);
    if (!sheet) throw new BonusError(404, '找不到這張獎金表');
    if (sheet.status === 'pending_review') throw new BonusError(409, '這張獎金表已送審，要修改請先取消送審或由覆核人員退回');
    if (sheet.status !== 'draft') throw new BonusError(409, '這張獎金表已核定，要修改請先取消核定');
    return sheet;
  };
  const num = (v, label, { min = 0, max = 1e9, integer = false } = {}) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) throw new BonusError(400, label);
    return n;
  };

  api.get('/bonus-sheets', manage, async (req, res) => {
    try {
      const [sheets] = await pool.execute('SELECT id FROM bonus_sheets ORDER BY year DESC, quarter DESC');
      const list = [];
      for (const { id } of sheets) { const { sheet, rows, totals } = await loadSheet(pool, id); list.push({ ...sheet, rowCount: rows.length, totals }); }
      res.json(list);
    } catch (e) { fail(res, e, '讀取績效獎金失敗'); }
  });

  api.post('/bonus-sheets', manage, async (req, res) => {
    try {
      const year = num(req.body.year, '年度不正確', { min: 2000, max: 2100, integer: true });
      const quarter = num(req.body.quarter, '季別必須是 1～4', { min: 1, max: 4, integer: true });
      const payoutMonth = req.body.payoutMonth || defaultPayoutMonth(year, quarter);
      if (!isMonth(payoutMonth)) throw new BonusError(400, '發放月份格式不正確');
      const pool_ = req.body.poolAmount === undefined || req.body.poolAmount === '' ? 0 : num(req.body.poolAmount, '獎金池必須是大於等於 0 的整數', { integer: true });
      const note = req.body.note ? String(req.body.note).trim().slice(0, 500) : null;
      const [dup] = await pool.execute('SELECT id FROM bonus_sheets WHERE year = ? AND quarter = ?', [year, quarter]);
      if (dup[0]) throw new BonusError(409, `${year} 年第 ${quarter} 季已經有獎金表了`);
      const [r] = await pool.execute('INSERT INTO bonus_sheets (year, quarter, payoutMonth, poolAmount, redistribute, note, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?)', [year, quarter, payoutMonth, pool_, req.body.redistribute !== false, note, req.user.username]);
      const ids = [...new Set((Array.isArray(req.body.employeeIds) ? req.body.employeeIds : []).map(String))];
      if (ids.length > 0) {
        const [found] = await pool.query('SELECT employeeId FROM employees WHERE employeeId IN (?)', [ids]);
        for (const e of found) await pool.execute('INSERT IGNORE INTO bonus_rows (sheetId, employeeId) VALUES (?, ?)', [r.insertId, e.employeeId]);
      }
      res.status(201).json(await view(r.insertId, req.user));
    } catch (e) { fail(res, e, '新增獎金表失敗'); }
  });

  api.get('/bonus-sheets/:id', manage, async (req, res) => { try { res.json(await view(req.params.id, req.user)); } catch (e) { fail(res, e, '讀取績效獎金失敗'); } });

  api.put('/bonus-sheets/:id', manage, async (req, res) => {
    try {
      const sheet = await draftSheet(req.params.id);
      const payoutMonth = req.body.payoutMonth ?? sheet.payoutMonth;
      if (!isMonth(payoutMonth)) throw new BonusError(400, '發放月份格式不正確');
      const poolAmount = req.body.poolAmount === undefined ? Number(sheet.poolAmount) : num(req.body.poolAmount, '獎金池必須是大於等於 0 的整數', { integer: true });
      const note = req.body.note === undefined ? sheet.note : (String(req.body.note).trim().slice(0, 500) || null);
      await pool.execute('UPDATE bonus_sheets SET payoutMonth = ?, poolAmount = ?, redistribute = ?, note = ? WHERE id = ?', [payoutMonth, poolAmount, req.body.redistribute === undefined ? sheet.redistribute : !!req.body.redistribute, note, req.params.id]);
      res.json(await view(req.params.id, req.user));
    } catch (e) { fail(res, e, '修改獎金表失敗'); }
  });

  api.delete('/bonus-sheets/:id', manage, async (req, res) => {
    try { await draftSheet(req.params.id); await pool.execute('DELETE FROM bonus_sheets WHERE id = ?', [req.params.id]); res.json({ message: '已刪除' }); }
    catch (e) { fail(res, e, '刪除獎金表失敗'); }
  });

  // 加入人員（沒有評比，之後再填）
  api.post('/bonus-sheets/:id/rows', manage, async (req, res) => {
    try {
      await draftSheet(req.params.id);
      const ids = [...new Set((Array.isArray(req.body.employeeIds) ? req.body.employeeIds : []).map(String))];
      if (ids.length === 0) throw new BonusError(400, '請至少選擇一位員工');
      const [found] = await pool.query('SELECT employeeId FROM employees WHERE employeeId IN (?)', [ids]);
      if (found.length !== ids.length) throw new BonusError(404, '有員工找不到');
      for (const id of ids) await pool.execute('INSERT IGNORE INTO bonus_rows (sheetId, employeeId) VALUES (?, ?)', [req.params.id, id]);
      res.status(201).json(await view(req.params.id, req.user));
    } catch (e) { fail(res, e, '加入人員失敗'); }
  });

  // 修改一位的評比、額外獎勵、是否不發
  api.put('/bonus-sheets/:id/rows/:employeeId', manage, async (req, res) => {
    try {
      await draftSheet(req.params.id);
      const [[row]] = await pool.execute('SELECT id FROM bonus_rows WHERE sheetId = ? AND employeeId = ?', [req.params.id, req.params.employeeId]);
      if (!row) throw new BonusError(404, '這張獎金表沒有這位員工');
      const ratio = req.body.ratio === null || req.body.ratio === '' || req.body.ratio === undefined ? null : num(req.body.ratio, '績效評比必須是 0～1,000,000 的數字', { max: 1000000 });
      const extra = req.body.extraAmount === undefined || req.body.extraAmount === '' ? 0 : num(req.body.extraAmount, '額外獎勵必須是大於等於 0 的整數', { integer: true });
      const cut = (v) => (v ? String(v).trim().slice(0, 255) || null : null);
      await pool.execute('UPDATE bonus_rows SET ratio = ?, extraAmount = ?, extraNote = ?, excluded = ?, excludeReason = ? WHERE id = ?', [ratio, extra, cut(req.body.extraNote), !!req.body.excluded, req.body.excluded ? cut(req.body.excludeReason) : null, row.id]);
      res.json(await view(req.params.id, req.user));
    } catch (e) { fail(res, e, '修改績效獎金失敗'); }
  });
  api.delete('/bonus-sheets/:id/rows/:employeeId', manage, async (req, res) => {
    try {
      await draftSheet(req.params.id);
      const [r] = await pool.execute('DELETE FROM bonus_rows WHERE sheetId = ? AND employeeId = ?', [req.params.id, req.params.employeeId]);
      if (r.affectedRows === 0) throw new BonusError(404, '這張獎金表沒有這位員工');
      res.json(await view(req.params.id, req.user));
    } catch (e) { fail(res, e, '移除人員失敗'); }
  });

  // 驗證並把金額凍結、寫入發放月份的薪資加項（送審與核定前都用同一組檢查）
  const checkReady = async (id) => {
    const [[sheet]] = await pool.execute('SELECT * FROM bonus_sheets WHERE id = ?', [id]);
    if (!sheet) throw new BonusError(404, '找不到這張獎金表');
    await assertPayoutEditable(pool, sheet.payoutMonth);
    const { sheet: s, rows, totals } = await loadSheet(pool, id);
    if (s.poolAmount <= 0 && totals.extraTotal <= 0) throw new BonusError(400, '獎金池是 0，沒有可發放的金額');
    if (totals.total <= 0) throw new BonusError(400, '沒有任何人可發放：請確認績效評比與在職狀態');
    return { s, rows };
  };
  const applyApproval = async (id, approver, note) => {
    const { s, rows } = await checkReady(id);
      const name = bonusName(s);
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        for (const r of rows) {
          await conn.execute('UPDATE bonus_rows SET baseAmount = ?, finalAmount = ? WHERE sheetId = ? AND employeeId = ?', [r.baseAmount, r.finalAmount, s.id, r.employeeId]);
          await conn.execute('DELETE FROM payroll_adjustments WHERE month = ? AND employeeId = ? AND kind = ? AND name = ?', [s.payoutMonth, r.employeeId, 'add', name]);
          if (r.finalAmount > 0) await conn.execute('INSERT INTO payroll_adjustments (month, employeeId, kind, name, amount, note, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?)', [s.payoutMonth, r.employeeId, 'add', name, r.finalAmount, `${BONUS_NOTE_PREFIX} ${s.id}`, approver]);
        }
        await conn.execute('INSERT IGNORE INTO payroll_adjustment_columns (month, kind, name) VALUES (?, ?, ?)', [s.payoutMonth, 'add', name]);
        await conn.execute(`UPDATE bonus_sheets SET status = 'approved', approvedBy = ?, approvedAt = NOW(), reviewNote = ?, returnNote = NULL WHERE id = ?`, [approver, note, s.id]);
        await conn.commit();
      } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  };

  // 簽核：沿用「薪資覆核人員」。有指定覆核人員就要先送審、由別人核准；沒有指定就由人資直接核定
  const abilities = async (sheet, user) => {
    const settings = await getReviewSettings(pool);
    const required = settings.reviewers.length > 0;
    const reviewer = !!user.employeeId && settings.reviewers.some((r) => r.employeeId === user.employeeId);
    return {
      required,
      canSubmit: required && sheet.status === 'draft',
      directApprove: !required && sheet.status === 'draft',
      canWithdraw: sheet.status === 'pending_review' && (user.role === 'admin' || sheet.submittedBy === user.username),
      canReview: sheet.status === 'pending_review' && reviewer && (sheet.submittedBy !== user.username || user.role === 'admin'),   // 被指定的管理員可覆核自己送審的
      isReviewer: reviewer,
    };
  };
  const view = async (id, user) => { const d = await loadSheet(pool, id); return { ...d, review: await abilities(d.sheet, user) }; };

  api.post('/bonus-sheets/:id/submit', manage, async (req, res) => {
    try {
      const sheet = await draftSheet(req.params.id);
      const settings = await getReviewSettings(pool);
      if (settings.reviewers.length === 0) throw new BonusError(409, '尚未指定覆核人員，請直接核定，或先到「計薪規則」指定覆核人員');
      const { s } = await checkReady(sheet.id);
      await pool.execute(`UPDATE bonus_sheets SET status = 'pending_review', submittedBy = ?, submittedAt = NOW(), returnedBy = NULL, returnedAt = NULL, returnNote = NULL, reviewNote = NULL WHERE id = ?`, [req.user.username, sheet.id]);
      const others = settings.reviewers.filter((r) => r.username !== req.user.username);
      await sendPersonal(pool, others.map((r) => r.email ?? r.username), `績效獎金待覆核：${bonusName(s)}`, `${req.user.username} 已送出 ${bonusName(s)}（隨 ${s.payoutMonth} 薪資發放），請登入系統到「績效獎金」覆核（核准或退回）。`);
      res.json(await view(sheet.id, req.user));
    } catch (e) { fail(res, e, '送審失敗'); }
  });

  api.post('/bonus-sheets/:id/withdraw', manage, async (req, res) => {
    try {
      const [[sheet]] = await pool.execute('SELECT * FROM bonus_sheets WHERE id = ?', [req.params.id]);
      if (!sheet) throw new BonusError(404, '找不到這張獎金表');
      if (sheet.status !== 'pending_review') throw new BonusError(409, '這張獎金表目前不是待覆核狀態');
      if (req.user.role !== 'admin' && sheet.submittedBy !== req.user.username) throw new BonusError(403, '只有送審的人或管理員可以取消送審');
      await pool.execute(`UPDATE bonus_sheets SET status = 'draft', submittedBy = NULL, submittedAt = NULL WHERE id = ?`, [sheet.id]);
      res.json(await view(sheet.id, req.user));
    } catch (e) { fail(res, e, '取消送審失敗'); }
  });

  api.post('/bonus-sheets/:id/return', manage, async (req, res) => {
    try {
      const [[sheet]] = await pool.execute('SELECT * FROM bonus_sheets WHERE id = ?', [req.params.id]);
      if (!sheet) throw new BonusError(404, '找不到這張獎金表');
      const ab = await abilities(sheet, req.user);
      if (sheet.status !== 'pending_review') throw new BonusError(409, '這張獎金表目前不是待覆核狀態');
      if (!ab.isReviewer) throw new BonusError(403, '您不是被指定的覆核人員');
      if (!ab.canReview) throw new BonusError(403, '送審人與覆核人不能是同一個人');
      const reason = String(req.body.note ?? '').trim();
      if (!reason) throw new BonusError(400, '退回請填寫原因');
      await pool.execute(`UPDATE bonus_sheets SET status = 'draft', returnedBy = ?, returnedAt = NOW(), returnNote = ?, submittedBy = NULL, submittedAt = NULL WHERE id = ?`, [req.user.username, reason.slice(0, 255), sheet.id]);
      await sendPersonal(pool, [sheet.submittedBy], `績效獎金被退回：${bonusName(sheet)}`, `${bonusName(sheet)} 被 ${req.user.username} 退回，原因：${reason}。請修正後重新送審。`);
      res.json(await view(sheet.id, req.user));
    } catch (e) { fail(res, e, '退回失敗'); }
  });

  // 核定：沒有覆核人員 → 人資直接核定；有覆核人員 → 只有待覆核的表、由被指定且不是送審人的覆核人員核准
  api.post('/bonus-sheets/:id/approve', manage, async (req, res) => {
    try {
      const [[sheet]] = await pool.execute('SELECT * FROM bonus_sheets WHERE id = ?', [req.params.id]);
      if (!sheet) throw new BonusError(404, '找不到這張獎金表');
      if (sheet.status === 'approved') throw new BonusError(409, '這張獎金表已經核定了');
      const ab = await abilities(sheet, req.user);
      if (ab.required) {
        if (sheet.status === 'draft') throw new BonusError(409, '已指定覆核人員：請先送審，由覆核人員核准');
        if (!ab.isReviewer) throw new BonusError(403, '您不是被指定的覆核人員');
        if (!ab.canReview) throw new BonusError(403, '送審人與覆核人不能是同一個人');
      } else if (sheet.status !== 'draft') throw new BonusError(409, '這張獎金表目前不是草稿');
      const note = String(req.body?.note ?? '').trim().slice(0, 255) || null;
      await applyApproval(sheet.id, req.user.username, note);
      if (sheet.submittedBy) await sendPersonal(pool, [sheet.submittedBy], `績效獎金已核准：${bonusName(sheet)}`, `${bonusName(sheet)} 已由 ${req.user.username} 核准，金額已寫入 ${sheet.payoutMonth} 的薪資加項；請到人事成本重新產生該月試算。`);
      res.json(await view(sheet.id, req.user));
    } catch (e) { fail(res, e, '核定績效獎金失敗'); }
  });

  // 取消核定：移除寫進薪資加項的金額，回到草稿（發放月份薪資已鎖定或送審就不能）
  api.post('/bonus-sheets/:id/reopen', manage, async (req, res) => {
    try {
      const [[sheet]] = await pool.execute('SELECT * FROM bonus_sheets WHERE id = ?', [req.params.id]);
      if (!sheet) throw new BonusError(404, '找不到這張獎金表');
      if (sheet.status !== 'approved') throw new BonusError(409, '這張獎金表還沒有核定');
      await assertPayoutEditable(pool, sheet.payoutMonth);
      const name = bonusName(sheet);
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.execute('DELETE FROM payroll_adjustments WHERE month = ? AND kind = ? AND name = ?', [sheet.payoutMonth, 'add', name]);
        await conn.execute('DELETE FROM payroll_adjustment_columns WHERE month = ? AND kind = ? AND name = ?', [sheet.payoutMonth, 'add', name]);
        await conn.execute('UPDATE bonus_rows SET baseAmount = NULL, finalAmount = NULL WHERE sheetId = ?', [sheet.id]);
        await conn.execute(`UPDATE bonus_sheets SET status = 'draft', approvedBy = NULL, approvedAt = NULL, submittedBy = NULL, submittedAt = NULL, reviewNote = NULL WHERE id = ?`, [sheet.id]);
        await conn.commit();
      } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
      res.json(await view(req.params.id, req.user));
    } catch (e) { fail(res, e, '取消核定失敗'); }
  });
}
export { BonusError };
