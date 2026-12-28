// 登入方式：「僅單一登入」模式。開啟後（且 Microsoft 或 Google 單一登入至少有一個已啟用）：
//   * 一般帳號不能用密碼登入（登入頁也不顯示密碼表單）、不能改密碼、不能被重設密碼、新增員工不顯示臨時密碼
//   * 管理員帳號保留密碼登入、改密碼與被重設（SSO 出問題時的備援）
// 設定存在資料庫（login_settings，預設關閉）。沒有任何單一登入可用時，即使設定是開啟也視為關閉，避免把全公司鎖在外面。
export class LoginModeError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }

export async function getLoginSettings(pool) {
  const [[row]] = await pool.query('SELECT ssoOnly FROM login_settings WHERE id = 1');
  return { ssoOnly: !!row?.ssoOnly };
}

// 實際生效的僅 SSO：設定開啟，而且目前真的有可用的單一登入
export async function isSsoOnly(pool, ssoAvailable) {
  return ssoAvailable() && (await getLoginSettings(pool)).ssoOnly;
}

// 這個角色現在能不能用密碼（登入、改密碼、被重設）：管理員永遠可以
export const passwordAllowed = (ssoOnly, role) => !ssoOnly || role === 'admin';

export async function saveLoginSettings(pool, body, { ssoAvailable, actor }) {
  const ssoOnly = body?.ssoOnly === true;
  if (ssoOnly && !ssoAvailable()) throw new LoginModeError(409, '尚未啟用單一登入（Microsoft 或 Google），不能停用密碼登入', 'NO_SSO');
  await pool.execute('INSERT INTO login_settings (id, ssoOnly, updatedBy) VALUES (1, ?, ?) ON DUPLICATE KEY UPDATE ssoOnly = VALUES(ssoOnly), updatedBy = VALUES(updatedBy)', [ssoOnly, actor ?? null]);
}

export function registerLoginModeRoutes({ app, api, pool, requireRole, ssoAvailable, providers }) {
  const fail = (res, error, fallback) => {
    if (error instanceof LoginModeError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error(`${fallback}:`, error);
    res.status(500).json({ error: fallback, detail: error.message });
  };
  // 登入頁用（公開）：是否只允許單一登入
  app.get('/api/auth/mode', async (req, res) => {
    try { res.json({ ssoOnly: await isSsoOnly(pool, ssoAvailable) }); } catch { res.json({ ssoOnly: false }); }
  });
  api.get('/settings/login', requireRole('admin'), async (req, res) => {
    try { res.json({ ...(await getLoginSettings(pool)), ssoAvailable: ssoAvailable(), providers: providers() }); } catch (error) { fail(res, error, '讀取登入方式設定失敗'); }
  });
  api.put('/settings/login', requireRole('admin'), async (req, res) => {
    try { await saveLoginSettings(pool, req.body, { ssoAvailable, actor: req.user.username }); res.json({ message: '登入方式設定已儲存' }); } catch (error) { fail(res, error, '儲存登入方式設定失敗'); }
  });
}
