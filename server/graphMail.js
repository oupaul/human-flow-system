// Microsoft 365（Graph）寄信：用 Azure 應用程式（租用戶 ID、用戶端 ID、用戶端密碼）以應用程式身分取得 token，
// 再呼叫 /users/{寄件信箱}/sendMail。不需要額外套件（Node 內建 fetch）。
// Azure 需要：應用程式權限 Mail.Send 並經管理員同意；建議再用 Exchange 的應用程式存取原則限制只能用指定信箱。
import crypto from 'node:crypto';

const TOKEN_MARGIN_MS = 5 * 60 * 1000;      // 到期前 5 分鐘就換新的
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024; // sendMail 單封含附件約 4 MB（base64 後會變大），保守限制附件合計 3 MB
const tokens = new Map();                    // key（租用戶＋用戶端＋密碼雜湊）→ { token, expiresAt }

export const graphConfigured = (s) => s?.mail_provider === 'graph' && !!(s.graph_tenant_id && s.graph_client_id && s.graph_client_secret && s.graph_sender);

// 把 Graph／Azure 的錯誤轉成看得懂的說明
function explain(status, body) {
  const code = String(body?.error?.code ?? body?.error ?? '');
  const message = String(body?.error?.message ?? body?.error_description ?? '').split('\n')[0].slice(0, 200);
  const hints = {
    invalid_client: '用戶端密碼不正確或已過期，請到 Azure 重新建立密碼',
    unauthorized_client: '這個應用程式沒有被允許使用此租用戶',
    ErrorAccessDenied: '沒有寄信權限：請確認已授予 Mail.Send 應用程式權限並經管理員同意，且應用程式存取原則允許這個寄件信箱',
    ErrorInvalidUser: '寄件信箱不存在或沒有信箱',
    MailboxNotEnabledForRESTAPI: '寄件信箱不是 Exchange Online 信箱，無法用 Graph 寄信',
    ErrorSendAsDenied: '沒有以這個寄件信箱寄信的權限',
    ApplicationThrottled: '被 Microsoft 暫時限流，請稍後再試',
  };
  const hint = hints[code] ?? (status === 401 ? '驗證失敗，請檢查租用戶 ID、用戶端 ID 與用戶端密碼' : status === 403 ? hints.ErrorAccessDenied : status === 404 ? hints.ErrorInvalidUser : '');
  return `Microsoft 365 寄信失敗（${status}${code ? ` ${code}` : ''}）${hint ? `：${hint}` : message ? `：${message}` : ''}`;
}

async function getToken(s) {
  const key = crypto.createHash('sha256').update(`${s.graph_tenant_id}|${s.graph_client_id}|${s.graph_client_secret}`).digest('hex');
  const cached = tokens.get(key);
  if (cached && cached.expiresAt - TOKEN_MARGIN_MS > Date.now()) return cached.token;
  const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(s.graph_tenant_id)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: s.graph_client_id, client_secret: s.graph_client_secret, scope: 'https://graph.microsoft.com/.default' }),
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw new Error(explain(response.status, body));
  tokens.set(key, { token: body.access_token, expiresAt: Date.now() + Number(body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

const addresses = (value) => (Array.isArray(value) ? value : String(value ?? '').split(/[,;]/)).map((a) => String(a).trim()).filter(Boolean);

// 與 nodemailer 的 sendMail 參數相同的子集：{ to, subject, text, attachments: [{ filename, content, contentType }] }
export async function sendViaGraph(settings, { to, subject, text, attachments = [] }) {
  const recipients = addresses(to);
  if (recipients.length === 0) throw new Error('沒有收件人');
  const files = attachments.map((a) => ({ name: a.filename, type: a.contentType || 'application/octet-stream', bytes: Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content ?? '') }));
  if (files.reduce((sum, f) => sum + f.bytes.length, 0) > MAX_ATTACHMENT_BYTES) throw new Error('附件太大：用 Microsoft 365 寄信時附件合計不能超過 3 MB');
  const payload = JSON.stringify({
    message: {
      subject,
      body: { contentType: 'Text', content: text ?? '' },
      toRecipients: recipients.map((address) => ({ emailAddress: { address } })),
      attachments: files.map((f) => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: f.name, contentType: f.type, contentBytes: f.bytes.toString('base64') })),
    },
    saveToSentItems: false,
  });
  const url = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(settings.graph_sender)}/sendMail`;
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${await getToken(settings)}`, 'Content-Type': 'application/json' }, body: payload, signal: AbortSignal.timeout(30000) });
    if (response.status === 202) return;
    if ((response.status === 429 || response.status === 503) && attempt === 0) {   // 被限流：照 Retry-After 等一下再試一次
      const wait = Math.min(Number(response.headers.get('retry-after')) || 3, 10);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    if (response.status === 401 && attempt === 0) { tokens.clear(); continue; }   // token 被撤銷：清掉快取重新取一次
    throw new Error(explain(response.status, await response.json().catch(() => ({}))));
  }
}

export const clearGraphTokens = () => tokens.clear();
