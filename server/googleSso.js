// Google Workspace 單一登入：跟 Microsoft 登入一樣不使用 client secret。
//   * 登入頁用 Google 官方的「Sign in with Google」元件，瀏覽器取得 Google 簽發的 id_token（JWT）後交給後端。
//   * 後端不信任前端說了什麼，只信任 Google 簽發的 id_token：用 Google 公開的 JWKS 驗證簽章，
//     並檢查 issuer、audience（本系統的用戶端 ID）、有效期限、nonce、信箱已驗證，
//     以及「hd（Workspace 網域）必須等於設定的公司網域」且信箱網域也一樣：個人 @gmail.com 沒有 hd，一律拒絕。
//   * 整個流程沒有祕密，只需要 GOOGLE_CLIENT_ID 與 GOOGLE_HOSTED_DOMAIN 兩個公開設定；兩個都設才會啟用（沒有網域限制就不啟用）。

import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { SsoError } from './microsoftSso.js';

const JWKS_TTL_MS = 60 * 60 * 1000;
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
let jwksCache = { uri: null, keys: null, fetchedAt: 0 };

export function googleConfig(env = process.env) {
  const clientId = (env.GOOGLE_CLIENT_ID || '').trim();
  const hostedDomain = (env.GOOGLE_HOSTED_DOMAIN || '').trim().toLowerCase().replace(/^@/, '');
  return {
    enabled: Boolean(clientId && hostedDomain),
    clientId,
    hostedDomain,
    // 測試用覆寫；預設使用 Google 的公開金鑰端點
    jwksUri: env.GOOGLE_JWKS_URI || 'https://www.googleapis.com/oauth2/v3/certs',
  };
}

async function getKeys(jwksUri, { forceRefresh = false } = {}) {
  const fresh = jwksCache.uri === jwksUri && jwksCache.keys && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS;
  if (fresh && !forceRefresh) return jwksCache.keys;
  const response = await fetch(jwksUri, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`取得 Google 公開金鑰失敗（HTTP ${response.status}）`);
  const body = await response.json();
  jwksCache = { uri: jwksUri, keys: body.keys || [], fetchedAt: Date.now() };
  return jwksCache.keys;
}

// 驗證 id_token，成功回傳 claims；失敗丟 SsoError。nonce 需與前端登入時產生的值一致
export async function verifyGoogleIdToken(idToken, nonce, config = googleConfig()) {
  if (!config.enabled) throw new SsoError('not_configured', '尚未設定 Google 單一登入');
  if (typeof idToken !== 'string' || idToken.split('.').length !== 3) throw new SsoError('token_exchange_failed', 'id_token 格式不正確');

  const decoded = jwt.decode(idToken, { complete: true });
  const kid = decoded?.header?.kid;
  if (!kid || decoded.header.alg !== 'RS256') throw new SsoError('token_exchange_failed', 'id_token 標頭不正確');

  // 找不到金鑰時重抓一次（Google 會輪替簽章金鑰）
  let keys = await getKeys(config.jwksUri);
  let jwk = keys.find((k) => k.kid === kid);
  if (!jwk) {
    keys = await getKeys(config.jwksUri, { forceRefresh: true });
    jwk = keys.find((k) => k.kid === kid);
  }
  if (!jwk) throw new SsoError('token_exchange_failed', '找不到對應的簽章金鑰');

  let claims;
  try {
    claims = jwt.verify(idToken, crypto.createPublicKey({ key: jwk, format: 'jwk' }), { algorithms: ['RS256'], audience: config.clientId, issuer: ISSUERS });
  } catch (error) {
    throw new SsoError(error.name === 'TokenExpiredError' ? 'invalid_state' : 'token_exchange_failed', `id_token 驗證失敗：${error.message}`);
  }
  if (!nonce || claims.nonce !== nonce) throw new SsoError('invalid_state', 'nonce 不符');
  if (claims.email_verified !== true) throw new SsoError('email_not_verified', '此 Google 帳號的信箱尚未驗證');
  const email = String(claims.email || '').trim().toLowerCase();
  if (!email) throw new SsoError('no_email', '此 Google 帳號沒有可用的電子郵件');
  // 公司網域：Workspace 帳號的 hd 與信箱網域都要等於設定的網域（個人 Gmail 沒有 hd）
  if (String(claims.hd || '').toLowerCase() !== config.hostedDomain || email.slice(email.lastIndexOf('@') + 1) !== config.hostedDomain) {
    throw new SsoError('wrong_domain', '此 Google 帳號不屬於公司網域');
  }
  return claims;
}
