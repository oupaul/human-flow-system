// 系統狀態：把各項服務的健康狀況集中起來（只有管理員看得到），並在「變成異常」時主動通知、恢復時再通知一次。
//   * 核心：後端、資料庫（實際跑一個查詢量回應時間與連線數）
//   * 備份：備份服務心跳、最近一次備份、NAS 上傳、備份資料夾剩餘空間（備份異常本來就有每天一次的專用警示，這裡只顯示不重複通知）
//   * 通知：通道設定與最近一次寄送結果；背景工作：每個定時工作的最後執行時間與結果，超過預期間隔 2 倍沒跑算「停擺」
//   * 整合：資產來源（庫存系統）連線、單一登入設定；儲存：附件資料夾所在磁碟
// 每個項目回傳「狀態＋代碼＋參數」，畫面依代碼翻譯；alertText 是中文說明，只給警示信使用。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { BACKUP_DIR, backupSummary } from './backupHealth.js';
import { loadSettings as loadAssetSettings, testConnection as testAssetConnection } from './assetSource.js';
import { getNotificationSettings, sendNotification } from './notifications.js';
import { microsoftConfig } from './microsoftSso.js';
import { googleConfig } from './googleSso.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STARTED_AT = Date.now();
const CACHE_MS = 30 * 1000;
export const RENOTIFY_MINUTES = 24 * 60;     // 同一項持續異常時，最多每天通知一次
const SLOW_DB_MS = 500;
const DISK_WARN_PCT = 15;
const DISK_ERROR_PCT = 5;
const JOB_GRACE_MINUTES = 10;                 // 預期間隔 2 倍再加寬限才算停擺
const STARTUP_QUIET_MINUTES = 20;             // 剛啟動時，還沒輪到的工作不算有問題

let version = '';
try { version = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version ?? ''; } catch { /* 沒有版本就留空 */ }

const item = (key, group, status, code, params = {}, extra = {}) => ({ key, group, status, code, params, alertText: '', alert: false, ...extra });

async function diskItem(key, group, label, dir) {
  try {
    const s = await fs.promises.statfs(dir);
    const total = Number(s.blocks) * Number(s.bsize); const free = Number(s.bavail) * Number(s.bsize);
    const pct = total > 0 ? Math.round((free / total) * 1000) / 10 : 0;
    const freeGb = Math.round((free / 1024 ** 3) * 10) / 10;
    const status = pct < DISK_ERROR_PCT ? 'error' : pct < DISK_WARN_PCT ? 'warn' : 'ok';
    return item(key, group, status, 'space', { freeGb, pct }, { alert: key === 'storage.uploads' && status === 'error', alertText: `${label}所在磁碟剩餘 ${freeGb} GB（${pct}%）` });
  } catch {
    return item(key, group, 'warn', 'unavailable', {}, { alertText: `${label}讀不到（可能沒有掛載）` });
  }
}

async function checkDatabase(pool) {
  try {
    const t0 = Date.now();
    await pool.query('SELECT 1');
    const ms = Date.now() - t0;
    let conns = null; let max = null;
    try {
      const [[c]] = await pool.query("SHOW STATUS LIKE 'Threads_connected'");
      const [[m]] = await pool.query("SHOW VARIABLES LIKE 'max_connections'");
      conns = Number(c?.Value ?? 0) || null; max = Number(m?.Value ?? 0) || null;
    } catch { /* 沒有權限就不顯示連線數 */ }
    if (conns && max && conns / max > 0.8) return item('core.database', 'core', 'warn', 'highConn', { ms, conns, max }, { alert: false, alertText: `資料庫連線數偏高（${conns}／${max}）` });
    if (ms > SLOW_DB_MS) return item('core.database', 'core', 'warn', 'slow', { ms, conns, max }, { alertText: `資料庫回應偏慢（${ms} 毫秒）` });
    return item('core.database', 'core', 'ok', 'ok', { ms, conns, max });
  } catch (error) {
    return item('core.database', 'core', 'error', 'down', { error: String(error?.message ?? error).slice(0, 160) }, { alert: true, alertText: `資料庫連不上：${String(error?.message ?? error).slice(0, 120)}` });
  }
}

async function checkBackup(pool) {
  const out = [];
  try {
    const [[row]] = await pool.execute('SELECT smbEnabled, IFNULL(TIMESTAMPDIFF(SECOND, heartbeatAt, NOW()), NULL) AS heartbeatAge FROM backup_settings WHERE id = 1');
    const age = row?.heartbeatAge === null || row?.heartbeatAge === undefined ? null : Number(row.heartbeatAge);
    const smbEnabled = !!row?.smbEnabled;
    const summary = await backupSummary(pool);
    out.push(age !== null && age < 90 ? item('backup.worker', 'backup', 'ok', 'ok') : item('backup.worker', 'backup', 'error', 'down', {}, { alertText: '備份服務沒有在執行' }));
    if (summary.problems.includes('neverBacked')) out.push(item('backup.last', 'backup', 'error', 'never', {}, { alertText: '還沒有任何成功的備份' }));
    else if (summary.problems.includes('stale')) out.push(item('backup.last', 'backup', 'error', 'stale', { hours: summary.hoursSinceSuccess, at: summary.lastSuccessAt }, { alertText: `已 ${summary.hoursSinceSuccess} 小時沒有成功備份` }));
    else out.push(item('backup.last', 'backup', 'ok', 'ok', { hours: summary.hoursSinceSuccess, at: summary.lastSuccessAt }));
    out.push(!smbEnabled ? item('backup.upload', 'backup', 'off', 'disabled')
      : summary.problems.includes('uploadFailed') ? item('backup.upload', 'backup', 'warn', 'failed', {}, { alertText: '最近兩天上傳到 NAS 都失敗' })
        : item('backup.upload', 'backup', 'ok', 'ok'));
  } catch (error) {
    out.push(item('backup.worker', 'backup', 'warn', 'unknown', { error: String(error?.message ?? error).slice(0, 120) }, { alertText: '讀不到備份狀態' }));
  }
  const disk = await diskItem('backup.disk', 'backup', '備份資料夾', BACKUP_DIR);
  out.push(disk);
  return out;
}

async function checkNotify(pool, jobs) {
  const s = await getNotificationSettings(pool);
  const last = jobs.find((j) => j.name === 'notify:send');
  if (s.channel === 'none') return item('notify.channel', 'notify', 'warn', 'none', {}, { alertText: '通知通道還沒設定，所有提醒信都不會寄出' });
  const channel = s.channel;
  if (channel === 'smtp' && !s.smtp_host) return item('notify.channel', 'notify', 'warn', 'incomplete', { channel }, { alertText: '通知通道設為 Email，但還沒填 SMTP 主機' });
  if (channel === 'teams' && !s.teams_webhook_url) return item('notify.channel', 'notify', 'warn', 'incomplete', { channel }, { alertText: '通知通道設為 Teams，但還沒填 Webhook 網址' });
  if (!last || last.lastRunAt === null) return item('notify.channel', 'notify', 'ok', 'noSendYet', { channel });
  if (!last.lastOk) return item('notify.channel', 'notify', 'error', 'failed', { channel, error: last.lastError, minutesAgo: Number(last.minutesAgo) }, { alertText: `最近一次通知寄送失敗：${last.lastError ?? ''}` });
  return item('notify.channel', 'notify', 'ok', 'ok', { channel, minutesAgo: Number(last.minutesAgo) });
}

function jobItems(jobs) {
  const uptimeMin = (Date.now() - STARTED_AT) / 60000;
  return jobs.filter((j) => j.intervalMinutes !== null).map((j) => {
    const key = `job:${j.name}`;
    const params = { name: j.name, label: j.label, interval: Number(j.intervalMinutes), minutesAgo: j.minutesAgo === null ? null : Number(j.minutesAgo), error: j.lastError, runs: Number(j.runCount), fails: Number(j.failCount) };
    const opts = (message) => ({ alert: true, alertText: `背景工作「${j.label}」${message}`, label: j.label });
    if (j.lastRunAt === null) {
      return uptimeMin < STARTUP_QUIET_MINUTES ? item(key, 'jobs', 'ok', 'pending', params, { label: j.label })
        : item(key, 'jobs', 'warn', 'neverRun', params, { label: j.label, alertText: `背景工作「${j.label}」啟動後還沒執行過` });
    }
    if (!j.lastOk) return item(key, 'jobs', 'error', 'failed', params, opts(`最近一次執行失敗：${j.lastError ?? ''}`));
    if (Number(j.minutesAgo) > Number(j.intervalMinutes) * 2 + JOB_GRACE_MINUTES) return item(key, 'jobs', 'error', 'stalled', params, opts(`已經 ${Math.round(Number(j.minutesAgo) / 60 * 10) / 10} 小時沒有執行（預期每 ${j.intervalMinutes} 分鐘一次）`));
    return item(key, 'jobs', 'ok', 'ok', params, { label: j.label });
  });
}

async function checkIntegrations(pool) {
  const out = [];
  try {
    const s = await loadAssetSettings(pool);
    if (!(s.mode === 'http' && s.baseUrl && s.keyEnc)) out.push(item('integration.assetSource', 'integrations', 'off', 'disabled'));
    else {
      const t0 = Date.now();
      try {
        const r = await testAssetConnection(pool);
        out.push(item('integration.assetSource', 'integrations', 'ok', 'ok', { ms: Date.now() - t0, service: r.service, version: r.version }));
      } catch (error) {
        out.push(item('integration.assetSource', 'integrations', 'error', 'unreachable', { error: String(error?.message ?? error).slice(0, 160) }, { alert: true, alertText: `庫存系統（資產來源）連不上：${String(error?.message ?? error).slice(0, 120)}` }));
      }
    }
  } catch { out.push(item('integration.assetSource', 'integrations', 'warn', 'unknown', {}, { alertText: '讀不到資產來源設定' })); }
  out.push(microsoftConfig().enabled ? item('integration.microsoft', 'integrations', 'ok', 'configured') : item('integration.microsoft', 'integrations', 'off', 'disabled'));
  out.push(googleConfig().enabled ? item('integration.google', 'integrations', 'ok', 'configured') : item('integration.google', 'integrations', 'off', 'disabled'));
  return out;
}

const rank = { ok: 0, off: 0, warn: 1, error: 2 };
export function overallOf(items) { return items.reduce((worst, i) => (rank[i.status] > rank[worst] ? i.status : worst), 'ok'); }

async function collect(pool) {
  const [jobs] = await pool.query('SELECT name, label, intervalMinutes, lastRunAt, lastOk, lastError, runCount, failCount, TIMESTAMPDIFF(MINUTE, lastRunAt, NOW()) AS minutesAgo FROM system_jobs ORDER BY name').catch(() => [[]]);
  const items = [
    item('core.api', 'core', 'ok', 'ok', { uptimeSeconds: Math.round((Date.now() - STARTED_AT) / 1000), node: process.version, version }),
    await checkDatabase(pool),
    ...(await checkBackup(pool)),
    await checkNotify(pool, jobs).catch(() => item('notify.channel', 'notify', 'warn', 'unknown', {}, { alertText: '讀不到通知設定' })),
    ...jobItems(jobs),
    ...(await checkIntegrations(pool)),
    await diskItem('storage.uploads', 'storage', '附件資料夾', path.join(HERE, 'uploads')),
  ];
  return { overall: overallOf(items), checkedAt: new Date().toISOString(), startedAt: new Date(STARTED_AT).toISOString(), items };
}

let cache = { at: 0, promise: null };
// 30 秒內重複要求用同一份結果，避免頻繁查詢（尤其是外部整合的連線測試）；force 略過快取
export function getStatus(pool, { force = false } = {}) {
  if (!force && cache.promise && Date.now() - cache.at < CACHE_MS) return cache.promise;
  cache = { at: Date.now(), promise: collect(pool).catch((error) => { cache = { at: 0, promise: null }; throw error; }) };
  return cache.promise;
}
export const resetStatusCache = () => { cache = { at: 0, promise: null }; };

// ── 主動警示 ──────────────────────────────────────────────────────────
// states：目前記錄為「異常中」的項目（notifiedMinutesAgo：上次通知距今幾分鐘，沒通知過是 null）。
// 規則：變成異常 → 通知一次；持續異常 → 每 24 小時再通知一次；恢復 → 通知一次並清除；只看 alert=true 的項目
export function planAlerts(items, states, renotifyMinutes = RENOTIFY_MINUTES) {
  const byKey = new Map(states.map((s) => [s.checkKey, s]));
  const notify = []; const recovered = []; const stale = [];
  for (const it of items) {
    if (!it.alert && !byKey.has(it.key)) continue;
    const st = byKey.get(it.key);
    if (it.status === 'error' && it.alert) {
      if (!st || st.notifiedMinutesAgo === null || Number(st.notifiedMinutesAgo) >= renotifyMinutes) notify.push(it);
    } else if (st) recovered.push(it);
  }
  const present = new Set(items.map((i) => i.key));
  for (const st of states) if (!present.has(st.checkKey)) stale.push(st.checkKey);   // 項目已不存在（例如工作被移除）
  return { notify, recovered, stale };
}

export async function runStatusAlerts(pool) {
  const settings = await getNotificationSettings(pool);
  if (settings.channel === 'none') return { skipped: 'noChannel' };     // 沒有通道就不記狀態，設定好之後才會通知到仍在異常的項目
  const { items } = await getStatus(pool, { force: true });
  const [states] = await pool.query('SELECT checkKey, status, TIMESTAMPDIFF(MINUTE, lastNotifiedAt, NOW()) AS notifiedMinutesAgo FROM system_alert_state');
  const { notify, recovered, stale } = planAlerts(items, states.map((s) => ({ ...s, notifiedMinutesAgo: s.notifiedMinutesAgo === null ? null : Number(s.notifiedMinutesAgo) })));
  if (notify.length > 0) {
    await sendNotification(pool, `系統異常提醒（${notify.length} 項）`, `HR 系統有項目異常，請到「系統 → 系統狀態」查看：\n${notify.map((i) => `・${i.alertText || i.key}`).join('\n')}`);
    for (const i of notify) await pool.execute('INSERT INTO system_alert_state (checkKey, status, since, lastNotifiedAt, detail) VALUES (?, ?, NOW(), NOW(), ?) ON DUPLICATE KEY UPDATE lastNotifiedAt = NOW(), detail = VALUES(detail)', [i.key, 'error', String(i.alertText ?? '').slice(0, 255)]);
  }
  if (recovered.length > 0) {
    await sendNotification(pool, `系統異常已恢復（${recovered.length} 項）`, `以下項目已恢復正常：\n${recovered.map((i) => `・${i.label || i.key}`).join('\n')}`);
    await pool.query('DELETE FROM system_alert_state WHERE checkKey IN (?)', [recovered.map((i) => i.key)]);
  }
  if (stale.length > 0) await pool.query('DELETE FROM system_alert_state WHERE checkKey IN (?)', [stale]);
  return { notified: notify.length, recovered: recovered.length };
}

export function registerSystemStatusRoutes(api, { pool, requireRole }) {
  const admin = requireRole('admin');
  // 完整狀態：管理員專用；force=1（畫面的「立即檢查」）略過快取
  api.get('/system-status', admin, async (req, res) => {
    try { res.json(await getStatus(pool, { force: req.query.force === '1' })); }
    catch (error) { console.error('讀取系統狀態失敗：', error); res.status(500).json({ error: '讀取系統狀態失敗' }); }
  });
  // 儀表板用的摘要：只有總狀態與有問題的項目
  api.get('/system-status/summary', admin, async (req, res) => {
    try {
      const s = await getStatus(pool);
      const problems = s.items.filter((i) => i.status === 'error' || i.status === 'warn').map((i) => ({ key: i.key, status: i.status, label: i.label ?? null }));
      res.json({ overall: s.overall, checkedAt: s.checkedAt, errorCount: problems.filter((p) => p.status === 'error').length, warnCount: problems.filter((p) => p.status === 'warn').length, problems });
    } catch (error) { console.error('讀取系統狀態摘要失敗：', error); res.status(500).json({ error: '讀取系統狀態失敗' }); }
  });
}

// 給外部監控（例如 Uptime Kuma）：不需登入，只回「正常或異常」，不透露任何內部細節；有任何異常項目就回 503
export function registerPublicHealth(app, { pool }) {
  app.get('/api/health/status', async (req, res) => {
    try {
      const s = await getStatus(pool);
      res.status(s.overall === 'error' ? 503 : 200).json({ status: s.overall === 'error' ? 'error' : 'ok' });
    } catch { res.status(503).json({ status: 'error' }); }
  });
}
