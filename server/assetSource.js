// 資產來源：離職清單與員工資料顯示「這位同仁目前借了哪些設備」。
//   * 本系統不存資產資料，只在需要時去外部系統查（設定在「系統設定 → 資產來源」）：mode = none（不使用）或 http（外部唯讀整合 API）
//   * 外部系統只要實作 docs/integrations/asset-provider.md 的格式就能接（目前是自家的庫存系統）
//   * 用 Email 比對員工；金鑰加密存放、不回傳前端；查不到時只回報「暫時查不到」，絕不擋住離職流程
import crypto from 'crypto';

export class AssetError extends Error { constructor(status, message) { super(message); this.status = status; } }
const TIMEOUT_MS = 5000;
const CACHE_MS = 20000;
const cache = new Map(); // email → { at, data }

const secretKey = () => {
  if (!process.env.JWT_SECRET) throw new Error('缺少 JWT_SECRET，無法加密金鑰');
  return Buffer.from(crypto.hkdfSync('sha256', process.env.JWT_SECRET, 'hrms', 'asset-source-key', 32));
};
const encrypt = (plain) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const body = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
};
const decrypt = (stored) => {
  const raw = Buffer.from(stored, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
};

// 只接受 http／https 網址（不含帳密、查詢字串）；結尾的斜線與 /api/... 路徑去掉
export function normalizeBaseUrl(input) {
  const text = String(input ?? '').trim();
  if (!text) return '';
  let url;
  try { url = new URL(text); } catch { throw new AssetError(400, '網址格式不正確'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new AssetError(400, '網址必須以 http:// 或 https:// 開頭');
  if (url.username || url.password) throw new AssetError(400, '網址不能包含帳號密碼');
  if (url.search || url.hash) throw new AssetError(400, '網址不能包含查詢參數');
  return `${url.origin}${url.pathname.replace(/\/api\/integrations\/v1.*$/, '').replace(/\/+$/, '')}`;
}

export async function loadSettings(pool) {
  const [[row]] = await pool.execute('SELECT mode, baseUrl, keyEnc FROM asset_source_settings WHERE id = 1');
  return row ?? { mode: 'none', baseUrl: '', keyEnc: null };
}
const configured = (s) => s.mode === 'http' && !!s.baseUrl && !!s.keyEnc;

export async function settingsView(pool) {
  const s = await loadSettings(pool);
  return { mode: s.mode, baseUrl: s.baseUrl, hasKey: !!s.keyEnc, enabled: configured(s) };
}

export async function saveSettings(pool, { mode, baseUrl, apiKey }) {
  if (!['none', 'http'].includes(mode)) throw new AssetError(400, '資產來源類型不正確');
  const url = normalizeBaseUrl(baseUrl);
  const current = await loadSettings(pool);
  const key = String(apiKey ?? '').trim();
  if (key && (key.length < 16 || key.length > 200 || /\s/.test(key))) throw new AssetError(400, '金鑰格式不正確');
  if (mode === 'http' && !url) throw new AssetError(400, '請填寫庫存系統的網址');
  if (mode === 'http' && !key && !current.keyEnc) throw new AssetError(400, '請填寫 API 金鑰');
  await pool.execute('UPDATE asset_source_settings SET mode = ?, baseUrl = ?, keyEnc = ? WHERE id = 1', [mode, url, key ? encrypt(key) : current.keyEnc]);
  cache.clear();
}

// 呼叫外部系統；失敗一律轉成可讀的 AssetError（呼叫端只顯示「暫時查不到」加原因）
async function callProvider(settings, path) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${settings.baseUrl}/api/integrations/v1${path}`, { headers: { Authorization: `Bearer ${decrypt(settings.keyEnc)}`, Accept: 'application/json' }, signal: controller.signal });
    const body = await res.json().catch(() => null);
    if (res.status === 401) throw new AssetError(502, '庫存系統不接受這把金鑰，請確認金鑰是否正確或已被重新產生');
    if (res.status === 403) throw new AssetError(502, '庫存系統不允許這台主機查詢，請到庫存系統設定允許的來源 IP');
    if (res.status === 503) throw new AssetError(502, '庫存系統尚未啟用整合功能');
    if (res.status === 429) throw new AssetError(502, '查詢太頻繁，請稍後再試');
    if (!res.ok || !body || body.ok !== true) throw new AssetError(502, '庫存系統回應不正確');
    return body;
  } catch (error) {
    if (error instanceof AssetError) throw error;
    if (error.name === 'AbortError') throw new AssetError(504, '庫存系統沒有回應（逾時）');
    throw new AssetError(502, '連不到庫存系統，請確認網址與網路');
  } finally { clearTimeout(timer); }
}

export async function testConnection(pool) {
  const s = await loadSettings(pool);
  if (!configured(s)) throw new AssetError(400, '請先儲存網址與金鑰');
  const r = await callProvider(s, '/ping');
  return { service: r.service ?? '', version: r.version ?? '' };
}

// 某位同仁目前借用的項目。沒啟用回 { enabled: false }；查詢失敗回 { enabled: true, error }（不丟例外）
export async function holdingsFor(pool, email) {
  const s = await loadSettings(pool);
  if (!configured(s)) return { enabled: false };
  const address = String(email ?? '').trim().toLowerCase();
  if (!address) return { enabled: true, items: [], count: 0, overdueCount: 0, error: '這位員工沒有 Email，無法查詢' };
  const hit = cache.get(address);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  try {
    const r = await callProvider(s, `/holdings?email=${encodeURIComponent(address)}`);
    const items = Array.isArray(r.items) ? r.items.map((i) => ({
      partNumber: String(i.partNumber ?? ''), partName: String(i.partName ?? ''), specification: i.specification ?? null, unit: i.unit ?? null,
      quantity: Number(i.quantity) || 0, outDate: i.outDate ?? null, dueDate: i.dueDate ?? null, overdue: !!i.overdue,
    })) : [];
    const data = { enabled: true, items, count: items.length, overdueCount: items.filter((i) => i.overdue).length, baseUrl: s.baseUrl };
    cache.set(address, { at: Date.now(), data });
    return data;
  } catch (error) {
    return { enabled: true, items: [], count: 0, overdueCount: 0, error: error instanceof AssetError ? error.message : '暫時查不到' };
  }
}

// 所有同仁的借用件數（員工列表一次取回）：{ enabled, people: { email: { count, overdueCount } } }；失敗回 { enabled: true, error }
export async function summaryByEmail(pool) {
  const s = await loadSettings(pool);
  if (!configured(s)) return { enabled: false };
  const hit = cache.get('__summary__');
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  try {
    const r = await callProvider(s, '/holdings/summary');
    const people = {};
    for (const p of Array.isArray(r.people) ? r.people : []) {
      const email = String(p.email ?? '').trim().toLowerCase();
      if (email) people[email] = { count: Number(p.count) || 0, overdueCount: Number(p.overdueCount) || 0 };
    }
    const data = { enabled: true, people };
    cache.set('__summary__', { at: Date.now(), data });
    return data;
  } catch (error) {
    return { enabled: true, people: {}, error: error instanceof AssetError ? error.message : '暫時查不到' };
  }
}

export function registerAssetSourceRoutes(api, { pool, requireRole }) {
  const staff = requireRole('admin', 'hr');
  const admin = requireRole('admin');
  const fail = (res, error, fallback) => {
    if (error instanceof AssetError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };
  api.get('/asset-source/settings', admin, async (req, res) => { try { res.json(await settingsView(pool)); } catch (e) { fail(res, e, '讀取資產來源設定失敗'); } });
  api.put('/asset-source/settings', admin, async (req, res) => {
    try { await saveSettings(pool, req.body ?? {}); res.json(await settingsView(pool)); } catch (e) { fail(res, e, '儲存資產來源設定失敗'); }
  });
  api.post('/asset-source/test', admin, async (req, res) => { try { res.json(await testConnection(pool)); } catch (e) { fail(res, e, '測試連線失敗'); } });
  // 畫面用來決定要不要顯示「借用中的設備」區塊（不含金鑰）
  api.get('/asset-source/status', staff, async (req, res) => { try { const s = await settingsView(pool); res.json({ enabled: s.enabled, baseUrl: s.enabled ? s.baseUrl : '' }); } catch (e) { fail(res, e, '讀取資產來源狀態失敗'); } });
  api.get('/asset-source/summary', staff, async (req, res) => { try { res.json(await summaryByEmail(pool)); } catch (e) { fail(res, e, '查詢借用中的設備失敗'); } });
  api.get('/asset-source/holdings', staff, async (req, res) => {
    try {
      const [[emp]] = await pool.execute('SELECT email FROM employees WHERE employeeId = ?', [String(req.query.employeeId ?? '')]);
      if (!emp) throw new AssetError(404, '找不到這位員工');
      res.json(await holdingsFor(pool, emp.email));
    } catch (e) { fail(res, e, '查詢借用中的設備失敗'); }
  });
}
