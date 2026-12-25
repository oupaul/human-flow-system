// 異常說明的下拉選項（可自訂）：每個選項有名稱（中文必填、英日選填）、是否必須填寫說明、適用的異常（遲到、早退、缺卡）、啟用與順序。
// 只能停用不能刪除；員工說明存的是選項代號（attendance_explanations.category），歷史說明永遠找得到名稱。
export class OptionError extends Error { constructor(status, message) { super(message); this.status = status; } }

export const KIND_COLUMN = { late: 'appliesLate', early: 'appliesEarly', missing: 'appliesMissing' };
const shape = (r) => ({
  id: r.id, code: r.code, labelZh: r.labelZh, labelEn: r.labelEn ?? '', labelJa: r.labelJa ?? '',
  requireReason: !!r.requireReason, appliesLate: !!r.appliesLate, appliesEarly: !!r.appliesEarly, appliesMissing: !!r.appliesMissing,
  active: !!r.active, sortOrder: Number(r.sortOrder), isBuiltin: !!r.isBuiltin,
});

export async function listOptions(pool) {
  const [rows] = await pool.query('SELECT * FROM attendance_explanation_options ORDER BY sortOrder, id');
  return rows.map(shape);
}
export async function getOption(pool, code) {
  const [[row]] = await pool.query('SELECT * FROM attendance_explanation_options WHERE code = ?', [String(code ?? '')]);
  return row ? shape(row) : null;
}
// 這個選項適用於這一天的哪些異常（kinds：['late','early','missing']）：只要有一種對得上就適用
// 「需請假」（到班太晚）和遲到共用「適用遲到」的選項設定
export const appliesTo = (option, kinds) => kinds.length === 0 || kinds.some((k) => option[KIND_COLUMN[k] ?? KIND_COLUMN.late]);

const label = (v, required = false) => {
  const s = String(v ?? '').trim();
  if (required && (!s || s.length > 30)) throw new OptionError(400, '選項名稱必填（最多 30 字）');
  if (s.length > 30) throw new OptionError(400, '選項名稱必填（最多 30 字）');
  return s || null;
};
const bool = (v, fallback) => (v === undefined ? fallback : !!v);

// 每種異常（遲到、早退、缺卡）至少要有一個啟用的選項可選，否則員工沒辦法說明
async function assertCoverage(pool) {
  const active = (await listOptions(pool)).filter((o) => o.active);
  for (const kind of Object.keys(KIND_COLUMN)) {
    if (!active.some((o) => o[KIND_COLUMN[kind]])) throw new OptionError(409, '遲到、早退、缺卡每一種都至少要有一個啟用的選項');
  }
}

export async function createOption(pool, body) {
  const labelZh = label(body.labelZh, true);
  const [[{ next }]] = await pool.query('SELECT COALESCE(MAX(sortOrder), 0) + 10 AS next FROM attendance_explanation_options');
  const [dup] = await pool.query('SELECT id FROM attendance_explanation_options WHERE labelZh = ?', [labelZh]);
  if (dup.length > 0) throw new OptionError(409, '已經有相同名稱的選項');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.execute(
      `INSERT INTO attendance_explanation_options (code, labelZh, labelEn, labelJa, requireReason, appliesLate, appliesEarly, appliesMissing, active, sortOrder, isBuiltin)
       VALUES ('', ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)`,
      [labelZh, label(body.labelEn), label(body.labelJa), bool(body.requireReason, true), bool(body.appliesLate, true), bool(body.appliesEarly, true), bool(body.appliesMissing, true), bool(body.active, true), next]);
    await conn.execute('UPDATE attendance_explanation_options SET code = ? WHERE id = ?', [`c${r.insertId}`, r.insertId]);
    await conn.commit();
    await assertCoverage(pool);
    return r.insertId;
  } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
}

export async function updateOption(pool, id, body) {
  const [[row]] = await pool.query('SELECT * FROM attendance_explanation_options WHERE id = ?', [id]);
  if (!row) throw new OptionError(404, '找不到這個選項');
  const labelZh = body.labelZh === undefined ? row.labelZh : label(body.labelZh, true);
  if (labelZh !== row.labelZh) {
    const [dup] = await pool.query('SELECT id FROM attendance_explanation_options WHERE labelZh = ? AND id <> ?', [labelZh, id]);
    if (dup.length > 0) throw new OptionError(409, '已經有相同名稱的選項');
  }
  const next = {
    labelEn: body.labelEn === undefined ? row.labelEn : label(body.labelEn), labelJa: body.labelJa === undefined ? row.labelJa : label(body.labelJa),
    requireReason: bool(body.requireReason, !!row.requireReason), appliesLate: bool(body.appliesLate, !!row.appliesLate), appliesEarly: bool(body.appliesEarly, !!row.appliesEarly),
    appliesMissing: bool(body.appliesMissing, !!row.appliesMissing), active: bool(body.active, !!row.active),
  };
  await pool.execute(
    'UPDATE attendance_explanation_options SET labelZh = ?, labelEn = ?, labelJa = ?, requireReason = ?, appliesLate = ?, appliesEarly = ?, appliesMissing = ?, active = ? WHERE id = ?',
    [labelZh, next.labelEn, next.labelJa, next.requireReason, next.appliesLate, next.appliesEarly, next.appliesMissing, next.active, id]);
  try { await assertCoverage(pool); }
  catch (error) { // 改完會讓某種異常沒有選項可選：還原
    await pool.execute('UPDATE attendance_explanation_options SET labelZh = ?, labelEn = ?, labelJa = ?, requireReason = ?, appliesLate = ?, appliesEarly = ?, appliesMissing = ?, active = ? WHERE id = ?',
      [row.labelZh, row.labelEn, row.labelJa, row.requireReason, row.appliesLate, row.appliesEarly, row.appliesMissing, row.active, id]);
    throw error;
  }
}

// 依傳入的 id 順序重排（必須包含全部選項）
export async function reorderOptions(pool, ids) {
  const list = Array.isArray(ids) ? ids.map(Number) : [];
  const all = await listOptions(pool);
  if (list.length !== all.length || new Set(list).size !== list.length || !all.every((o) => list.includes(o.id))) throw new OptionError(400, '請提供完整的排序清單');
  for (let i = 0; i < list.length; i += 1) await pool.execute('UPDATE attendance_explanation_options SET sortOrder = ? WHERE id = ?', [(i + 1) * 10, list[i]]);
}

export function registerExplanationOptionRoutes(api, { pool, requireRole }) {
  const hr = requireRole('admin', 'hr');
  const fail = (res, error, fallback) => {
    if (error instanceof OptionError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };
  // 任何登入者都能讀（員工要用它做下拉選單、顯示歷史說明的名稱）
  api.get('/attendance-explanation-options', async (req, res) => { try { res.json(await listOptions(pool)); } catch (e) { fail(res, e, '讀取異常說明選項失敗'); } });
  api.post('/attendance-explanation-options', hr, async (req, res) => { try { const id = await createOption(pool, req.body ?? {}); res.status(201).json({ id, options: await listOptions(pool) }); } catch (e) { fail(res, e, '新增選項失敗'); } });
  api.put('/attendance-explanation-options/order', hr, async (req, res) => { try { await reorderOptions(pool, req.body?.ids); res.json(await listOptions(pool)); } catch (e) { fail(res, e, '調整順序失敗'); } });
  api.put('/attendance-explanation-options/:id', hr, async (req, res) => { try { await updateOption(pool, Number(req.params.id), req.body ?? {}); res.json(await listOptions(pool)); } catch (e) { fail(res, e, '儲存選項失敗'); } });
}
