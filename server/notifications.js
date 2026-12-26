// 系統通知：新的請假/加班申請送出時通知 HR/主管去審核。
// 設定存在資料庫的 notification_settings 表（單一列，id=1），由「設定」頁面
// 維護；首次讀取若資料庫還沒有這筆設定，會用環境變數當初始值建立一筆
// （方便舊版只用 .env 設定的部署直接沿用），之後就以資料庫內容為主。
// 發送失敗都只會記錄一行 log，絕對不會讓申請/審核這類主要業務動作失敗。

import nodemailer from 'nodemailer';
import { recordSignal } from './jobTracker.js';
import { graphConfigured, sendViaGraph } from './graphMail.js';

// 通知寄送的結果會記一筆（給「系統狀態」顯示通道是不是正常）；記錄失敗不影響寄送
const SIGNAL = 'notify:send';
const signal = (pool, ok, error) => recordSignal(pool, SIGNAL, '通知寄送', ok, error).catch(() => {});

function envDefaults() {
  return {
    channel: process.env.NOTIFICATION_CHANNEL || 'none',
    smtp_host: process.env.SMTP_HOST || null,
    smtp_port: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : null,
    smtp_secure: process.env.SMTP_SECURE === 'true',
    smtp_allow_self_signed_cert: process.env.SMTP_ALLOW_SELF_SIGNED_CERT === 'true',
    smtp_from: process.env.SMTP_FROM || null,
    notification_to_emails: process.env.NOTIFICATION_TO_EMAILS || null,
    smtp_auth_method: process.env.SMTP_AUTH_METHOD || 'basic',
    smtp_user: process.env.SMTP_USER || null,
    smtp_password: process.env.SMTP_PASSWORD || null,
    smtp_oauth_user: process.env.SMTP_OAUTH_USER || null,
    smtp_oauth_client_id: process.env.SMTP_OAUTH_CLIENT_ID || null,
    smtp_oauth_client_secret: process.env.SMTP_OAUTH_CLIENT_SECRET || null,
    smtp_oauth_refresh_token: process.env.SMTP_OAUTH_REFRESH_TOKEN || null,
    teams_webhook_url: process.env.TEAMS_WEBHOOK_URL || null,
  };
}

// 取得目前的通知設定；資料庫沒有紀錄時，用環境變數當初始值建立一筆
export async function getNotificationSettings(pool) {
  const [rows] = await pool.execute('SELECT * FROM notification_settings WHERE id = 1');
  if (rows[0]) {
    return rows[0];
  }

  const defaults = envDefaults();
  await pool.execute(
    `INSERT INTO notification_settings
      (id, channel, smtp_host, smtp_port, smtp_secure, smtp_allow_self_signed_cert, smtp_from, notification_to_emails,
       smtp_auth_method, smtp_user, smtp_password, smtp_oauth_user, smtp_oauth_client_id,
       smtp_oauth_client_secret, smtp_oauth_refresh_token, teams_webhook_url)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      defaults.channel, defaults.smtp_host, defaults.smtp_port, defaults.smtp_secure, defaults.smtp_allow_self_signed_cert, defaults.smtp_from,
      defaults.notification_to_emails, defaults.smtp_auth_method, defaults.smtp_user, defaults.smtp_password,
      defaults.smtp_oauth_user, defaults.smtp_oauth_client_id, defaults.smtp_oauth_client_secret,
      defaults.smtp_oauth_refresh_token, defaults.teams_webhook_url,
    ]
  );

  const [newRows] = await pool.execute('SELECT * FROM notification_settings WHERE id = 1');
  return newRows[0];
}

function buildTransporter(settings) {
  const auth = settings.smtp_auth_method === 'oauth2'
    ? {
        type: 'OAuth2',
        user: settings.smtp_oauth_user,
        clientId: settings.smtp_oauth_client_id,
        clientSecret: settings.smtp_oauth_client_secret,
        refreshToken: settings.smtp_oauth_refresh_token,
      }
    : {
        user: settings.smtp_user,
        pass: settings.smtp_password,
      };

  return nodemailer.createTransport({
    host: settings.smtp_host,
    port: settings.smtp_port || 587,
    secure: !!settings.smtp_secure,
    // 內部轉信主機常不需要帳號密碼；沒填帳號時不做登入，否則會出現 Missing credentials
    ...(auth.user ? { auth } : {}),
    // 公司自架郵件伺服器常見自簽憑證或憑證鏈不完整，預設驗證會失敗
    // （unable to get local issuer certificate）；管理員在「系統設定」勾選
    // 「允許自簽憑證」後才會略過驗證，只建議在信任的內部網路環境使用
    tls: { rejectUnauthorized: !settings.smtp_allow_self_signed_cert },
  });
}

async function sendEmail(settings, subject, message) {
  if (!settings.notification_to_emails) {
    console.warn('[notifications] 未設定收件信箱，略過寄送 email 通知');
    return false;
  }

  if (settings.mail_provider === 'graph') {
    await sendViaGraph(settings, { to: settings.notification_to_emails, subject, text: message });
    return true;
  }
  const from = settings.smtp_from || settings.smtp_user || settings.smtp_oauth_user;
  const transporter = buildTransporter(settings);
  await transporter.sendMail({ from, to: settings.notification_to_emails, subject, text: message });
  return true;
}

// Microsoft Teams「傳入 Webhook」連接器格式（MessageCard）。若貴組織改用較新的
// Power Automate 工作流程 Webhook，payload 格式不同，需自行調整這裡的內容
async function sendTeams(settings, subject, message) {
  if (!settings.teams_webhook_url) {
    console.warn('[notifications] 未設定 Teams Webhook 網址，略過發送通知');
    return false;
  }

  const response = await fetch(settings.teams_webhook_url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      '@type': 'MessageCard',
      '@context': 'http://schema.org/extensions',
      summary: subject,
      themeColor: '0078D7',
      title: subject,
      text: message,
    }),
  });

  if (!response.ok) {
    throw new Error(`Teams webhook 回應 ${response.status}`);
  }
  return true;
}

async function dispatch(settings, subject, message) {
  if (settings.channel === 'smtp') return sendEmail(settings, subject, message);
  if (settings.channel === 'teams') return sendTeams(settings, subject, message);
  return false;
}

export async function ensureNotificationColumns(pool) {
  await pool.execute('ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS notify_individuals BOOLEAN NOT NULL DEFAULT FALSE');
}

// 寄給特定的人（簽核者、申請人）：需在設定中開啟「個人通知」並填好 SMTP。
// 一人一封，收件者彼此看不到；失敗只記錄 log
export async function sendPersonal(pool, recipients, subject, message) {
  let sent = 0;
  try {
    const settings = await getNotificationSettings(pool);
    const list = [...new Set(recipients.filter((r) => /^[^\s@,;]+@[^\s@,;]+$/.test(String(r || ''))))];
    if (!settings.notify_individuals || !mailConfigured(settings) || list.length === 0) return 0;
    const graph = settings.mail_provider === 'graph';
    const transporter = graph ? null : buildTransporter(settings);
    const from = settings.smtp_from || settings.smtp_user || settings.smtp_oauth_user;
    let lastError = null;
    for (const to of list) {
      try {
        if (graph) await sendViaGraph(settings, { to, subject, text: message });
        else await transporter.sendMail({ from, to, subject, text: message });
        sent += 1;
      } catch (error) {
        lastError = error.message;
        console.error(`[notifications] 個人通知寄送失敗（${to}）：`, error.message);
      }
    }
    if (lastError && sent === 0) await signal(pool, false, lastError); else if (sent > 0) await signal(pool, true);
  } catch (error) {
    console.error('[notifications] 個人通知失敗：', error.message);
  }
  return sent;
}

// 供業務流程（新申請送出時）呼叫：失敗只記錄 log，絕不拋出例外
export async function sendNotification(pool, subject, message) {
  try {
    const settings = await getNotificationSettings(pool);
    if (settings.channel === 'none') {
      return;
    }
    if (await dispatch(settings, subject, message)) await signal(pool, true);
  } catch (error) {
    console.error('[notifications] 發送通知失敗：', error.message);
    await signal(pool, false, error.message);
  }
}

// 供「設定」頁面的測試按鈕呼叫：失敗要讓呼叫端知道，不吞掉錯誤
export async function sendTestNotification(pool) {
  const settings = await getNotificationSettings(pool);
  if (settings.channel === 'none') {
    throw new Error('尚未選擇通知通道');
  }
  try {
    await dispatch(settings, 'HRMS 測試通知', '這是一封測試通知，收到代表通知設定正確。');
    await signal(pool, true);
  } catch (error) { await signal(pool, false, error.message); throw error; }
}

// 薪資單 PDF 這類「一定要讓人知道成功或失敗」的寄信：需要已設定 SMTP 主機；失敗會拋出例外（不像 sendPersonal 只記 log）
// 郵件已設定：SMTP 要有主機；Microsoft 365（Graph）要有租用戶 ID、用戶端 ID、用戶端密碼與寄件信箱
export const mailConfigured = (settings) => (settings.mail_provider === 'graph' ? graphConfigured(settings) : !!settings.smtp_host);

export async function isSmtpConfigured(pool) {
  return mailConfigured(await getNotificationSettings(pool));
}

export async function sendMailDirect(pool, { to, subject, text, attachments }) {
  const settings = await getNotificationSettings(pool);
  if (!mailConfigured(settings)) throw new Error('尚未設定 SMTP 郵件伺服器');
  const from = settings.smtp_from || settings.smtp_user || settings.smtp_oauth_user;
  try {
    if (settings.mail_provider === 'graph') await sendViaGraph(settings, { to, subject, text, attachments });
    else await buildTransporter(settings).sendMail({ from, to, subject, text, attachments });
    await signal(pool, true);
  }
  catch (error) { await signal(pool, false, error.message); throw error; }
}
