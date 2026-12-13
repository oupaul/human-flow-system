// 彈性工時（指定人員）的規則與人員指定。判定在 graceRules.evaluateDay：
//   * 上班時間晚於「最晚上班」＝遲到（分鐘數是晚了多少，仍套用寬限規則）
//   * 提早到（早於「最早上班」）的部分不算工時；實際工時＝下班－max(上班, 最早)－午休（區間至少 6 小時才扣午休，與時薪工時一致）
//   * 工時不足＝規定時數－實際工時（再扣掉已核准請假時段），再扣掉已算成遲到的分鐘，避免同一段時間重複計；
//     工時不足沿用「早退」欄位呈現（畫面標示為工時不足），只標示讓人資判斷，薪資不會自動扣
export class FlexError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const hhmm = (t) => String(t).slice(0, 5);
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

export async function ensureFlexSchema(pool) {
  await pool.execute(`CREATE TABLE IF NOT EXISTS flex_work_settings (id TINYINT PRIMARY KEY, earliest TIME NOT NULL DEFAULT '08:00:00', latest TIME NOT NULL DEFAULT '10:00:00', requiredMinutes INT NOT NULL DEFAULT 480, breakMinutes INT NOT NULL DEFAULT 90, updatedBy VARCHAR(100) NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`);
  await pool.execute('INSERT IGNORE INTO flex_work_settings (id) VALUES (1)');
  await pool.execute('ALTER TABLE employees ADD COLUMN IF NOT EXISTS flexTime BOOLEAN NOT NULL DEFAULT FALSE');
}

export async function getFlexSettings(pool) {
  const [[row]] = await pool.execute('SELECT earliest, latest, requiredMinutes, breakMinutes FROM flex_work_settings WHERE id = 1');
  return { earliest: hhmm(row?.earliest ?? '08:00'), latest: hhmm(row?.latest ?? '10:00'), requiredMinutes: Number(row?.requiredMinutes ?? 480), breakMinutes: Number(row?.breakMinutes ?? 90) };
}

export async function saveFlexSettings(pool, body, actor) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!time.test(String(body.earliest ?? '')) || !time.test(String(body.latest ?? ''))) throw new FlexError(400, '最早與最晚上班時間格式必須是 HH:MM');
  if (toMin(body.earliest) >= toMin(body.latest)) throw new FlexError(400, '最早上班時間必須早於最晚上班時間');
  const required = Number(body.requiredMinutes); const breakMin = Number(body.breakMinutes);
  if (!Number.isInteger(required) || required < 60 || required > 720) throw new FlexError(400, '每天應上班時數必須是 1 到 12 小時');
  if (!Number.isInteger(breakMin) || breakMin < 0 || breakMin > 240) throw new FlexError(400, '午休必須是 0 到 240 分鐘');
  if (toMin(body.latest) + required + breakMin > 24 * 60) throw new FlexError(400, '最晚上班時間加上應上班時數與午休後，超過當天 24:00（不支援跨午夜）');
  await pool.execute('UPDATE flex_work_settings SET earliest = ?, latest = ?, requiredMinutes = ?, breakMinutes = ?, updatedBy = ? WHERE id = 1', [`${body.earliest}:00`, `${body.latest}:00`, required, breakMin, actor ?? null]);
}

export async function listFlexEmployees(pool) {
  const [rows] = await pool.execute('SELECT employeeId, name, department, flexTime FROM employees WHERE active = TRUE ORDER BY department, employeeId');
  return rows.map((r) => ({ employeeId: r.employeeId, name: r.name, department: r.department, flexTime: !!r.flexTime }));
}

export async function setFlexEmployees(pool, employeeIds, enabled) {
  const ids = [...new Set((Array.isArray(employeeIds) ? employeeIds : []).map(String))];
  if (ids.length === 0) throw new FlexError(400, '請選擇要設定的員工');
  if (ids.length > 1000) throw new FlexError(400, '一次最多設定 1000 位');
  const [r] = await pool.query('UPDATE employees SET flexTime = ? WHERE employeeId IN (?)', [!!enabled, ids]);
  return { updated: r.affectedRows };
}

export function registerFlexRoutes(api, { pool, requireRole }) {
  const hr = requireRole('admin', 'hr');
  const fail = (res, error, fallback) => {
    if (error instanceof FlexError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };
  api.get('/attendance/flex-settings', hr, async (req, res) => { try { res.json({ ...(await getFlexSettings(pool)), employees: await listFlexEmployees(pool) }); } catch (e) { fail(res, e, '讀取彈性工時設定失敗'); } });
  api.put('/attendance/flex-settings', hr, async (req, res) => { try { await saveFlexSettings(pool, req.body ?? {}, req.user.username); res.json({ message: '彈性工時規則已儲存', ...(await getFlexSettings(pool)) }); } catch (e) { fail(res, e, '儲存彈性工時設定失敗'); } });
  api.put('/attendance/flex-employees', hr, async (req, res) => { try { res.json({ message: '已更新適用彈性工時的人員', ...(await setFlexEmployees(pool, req.body?.employeeIds, req.body?.enabled)) }); } catch (e) { fail(res, e, '設定彈性工時人員失敗'); } });
}
