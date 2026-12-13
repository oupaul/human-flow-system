// 備份的健康狀態、近 30 天紀錄、主機上實際存在的備份檔，以及（再驗證身分後的）下載。
// 實際備份由 backupWorker.js 執行；這裡只讀它留下的紀錄，並用唯讀掛載的備份目錄確認檔案真的存在。
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { BACKUP_FILE_RE } from './backupSmb.js';
import { sendNotification } from './notifications.js';

export const BACKUP_DIR = process.env.BACKUP_DIR_IN_CONTAINER || '/backups';
const STALE_HOURS = 36;           // 超過這麼久沒有成功的本機備份就警示
const HISTORY_DAYS = 30;
const SSO_FRESH_SECONDS = 30 * 60;
const MAX_FAILURES = 5;
const failures = new Map();       // 使用者 id → { count, until }

export class BackupDownloadError extends Error {
  constructor(status, message, code = null) { super(message); this.status = status; this.code = code; }
}

export async function ensureBackupRunsTable(pool) {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS backup_runs (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      kind ENUM('local', 'upload') NOT NULL,
      ok BOOLEAN NOT NULL,
      message VARCHAR(500) NULL,
      sizeBytes BIGINT NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_backup_runs_created (createdAt)
    )`);
}

const dayOf = (v) => String(v).slice(0, 10);
const todayStr = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// 主機上實際存在的備份檔（掛載不存在時回傳 null，畫面會提示要重新部署）
export function listBackupFiles(dir = BACKUP_DIR) {
  try {
    return fs.readdirSync(dir).filter((n) => BACKUP_FILE_RE.test(n)).map((name) => {
      const st = fs.statSync(path.join(dir, name));
      return { name, kind: name.startsWith('db-') ? 'db' : 'uploads', sizeBytes: st.size, modifiedAt: st.mtime.toISOString() };
    }).sort((a, b) => b.name.localeCompare(a.name));
  } catch { return null; }
}

// 備份檔名裡的日期時間（備份服務用台北時間命名）：db-20261213-023004.sql.gz → { date: '2026-12-13', time: '02:30', epoch }
const stampOf = (name) => {
  const m = /^(?:db|uploads)-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\./.exec(name);
  return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}`, epoch: Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+08:00`), key: `${m[1]}${m[2]}${m[3]}-${m[4]}${m[5]}${m[6]}` } : null;
};

// 每天磁碟上實際的備份：取當天最後一份，資料庫檔與附件檔的大小分開記
function filesByDay(files) {
  const days = new Map();
  for (const f of files ?? []) {
    const s = stampOf(f.name);
    if (!s) continue;
    const day = days.get(s.date) ?? { date: s.date, latest: null, bySet: new Map() };
    const set = day.bySet.get(s.key) ?? { key: s.key, time: s.time, epoch: s.epoch, dbBytes: null, uploadsBytes: null };
    if (f.kind === 'db') set.dbBytes = f.sizeBytes; else set.uploadsBytes = f.sizeBytes;
    day.bySet.set(s.key, set);
    days.set(s.date, day);
  }
  for (const day of days.values()) day.latest = [...day.bySet.values()].filter((s) => s.dbBytes !== null).sort((a, b) => b.key.localeCompare(a.key))[0] ?? null;
  return days;
}

// 近 30 天每天一列：本機備份與 NAS 上傳各自「有成功／只有失敗／沒有執行」；
// 沒有執行紀錄（例如紀錄功能啟用之前）但磁碟上有當天的備份檔，就以檔案為準（source: 'file'）
export async function backupHistory(pool, { workerAlive, smbEnabled, files = null }) {
  const onDisk = filesByDay(files);
  const today = todayStr();
  const from = addDays(today, -(HISTORY_DAYS - 1));
  const [runs] = await pool.execute(
    "SELECT kind, ok, message, sizeBytes, DATE_FORMAT(createdAt, '%Y-%m-%d %H:%i:%s') AS at FROM backup_runs WHERE createdAt >= ? ORDER BY createdAt", [`${from} 00:00:00`]);
  const days = [];
  for (let i = 0; i < HISTORY_DAYS; i += 1) {
    const date = addDays(today, -i);
    const pick = (kind) => {
      const list = runs.filter((r) => r.kind === kind && dayOf(r.at) === date);
      if (list.length === 0) {
        const set = kind === 'local' ? onDisk.get(date)?.latest : null;
        if (set) return { status: 'ok', source: 'file', at: `${date} ${set.time}:00`, sizeBytes: set.dbBytes + (set.uploadsBytes ?? 0), message: null, attempts: 0 };
        return { status: 'none', at: null, sizeBytes: null, message: null, attempts: 0 };
      }
      const good = list.filter((r) => r.ok);
      const shown = good.length > 0 ? good[good.length - 1] : list[list.length - 1];
      return { status: good.length > 0 ? 'ok' : 'failed', source: 'run', at: shown.at, sizeBytes: shown.sizeBytes === null ? null : Number(shown.sizeBytes), message: shown.message, attempts: list.length };
    };
    // 磁碟上當天最後一份的資料庫與附件大小（畫面顯示「合計（資料庫＋附件）」用）
    const latest = onDisk.get(date)?.latest;
    days.push({ date, local: pick('local'), upload: pick('upload'), dbBytes: latest?.dbBytes ?? null, uploadsBytes: latest?.uploadsBytes ?? null });
  }
  const [[last]] = await pool.execute("SELECT DATE_FORMAT(MAX(createdAt), '%Y-%m-%d %H:%i:%s') AS at, TIMESTAMPDIFF(HOUR, MAX(createdAt), NOW()) AS hoursAgo FROM backup_runs WHERE kind = 'local' AND ok = TRUE");
  // 連續成功天數：從今天（今天還沒到備份時間就從昨天）往前算
  let streak = 0;
  let cursor = days[0].local.status === 'ok' ? 0 : 1;
  while (cursor < days.length && days[cursor].local.status === 'ok') { streak += 1; cursor += 1; }
  // 最近一次成功：執行紀錄與磁碟上的備份檔（依檔名時間）取較新的
  const fileLatest = [...onDisk.values()].map((d) => d.latest).filter(Boolean).sort((a, b) => b.epoch - a.epoch)[0] ?? null;
  const fileHours = fileLatest ? Math.floor((Date.now() - fileLatest.epoch) / 3600000) : null;
  const runHours = last.at ? Number(last.hoursAgo) : null;
  const useFile = fileHours !== null && (runHours === null || fileHours < runHours);
  const lastAt = useFile ? `${new Date(fileLatest.epoch).toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })}` : last.at;
  const hoursAgo = useFile ? fileHours : runHours;
  const neverBacked = hoursAgo === null;
  const stale = neverBacked || hoursAgo > STALE_HOURS;
  const problems = [];
  if (!workerAlive) problems.push('workerDown');
  if (neverBacked) problems.push('neverBacked'); else if (stale) problems.push('stale');
  const recentUploadFailed = smbEnabled && days.slice(0, 2).some((d) => d.upload.status === 'failed') && !days.slice(0, 2).some((d) => d.upload.status === 'ok');
  if (recentUploadFailed) problems.push('uploadFailed');
  return {
    state: problems.some((p) => p !== 'uploadFailed') ? 'down' : problems.length > 0 ? 'warn' : 'ok',
    problems, lastSuccessAt: lastAt, hoursSinceSuccess: neverBacked ? null : hoursAgo, streakDays: streak, staleHours: STALE_HOURS, days,
  };
}

export async function backupSummary(pool) {
  const [[row]] = await pool.execute('SELECT smbEnabled, IFNULL(TIMESTAMPDIFF(SECOND, heartbeatAt, NOW()) < 90, 0) AS workerAlive FROM backup_settings WHERE id = 1');
  const history = await backupHistory(pool, { workerAlive: !!Number(row?.workerAlive), smbEnabled: !!row?.smbEnabled, files: listBackupFiles() });
  return { state: history.state, problems: history.problems, lastSuccessAt: history.lastSuccessAt, hoursSinceSuccess: history.hoursSinceSuccess };
}

// 再驗證身分：密碼登入重新輸入密碼，Microsoft 單一登入要求 30 分鐘內登入過；密碼錯太多次暫時鎖住
export async function assertReauth(pool, user, password) {
  const lock = failures.get(user.sub);
  if (lock && lock.count >= MAX_FAILURES && lock.until > Date.now()) throw new BackupDownloadError(429, '密碼錯誤次數過多，請 10 分鐘後再試');
  if (user.via === 'sso') {
    if (Date.now() / 1000 - Number(user.iat) > SSO_FRESH_SECONDS) throw new BackupDownloadError(403, '為了保護資料，請重新以單一登入（Microsoft 或 Google）登入後再下載備份', 'REAUTH_SSO');
    return;
  }
  const [[row]] = await pool.execute('SELECT password_hash FROM users WHERE id = ?', [user.sub]);
  if (!row || !password || !(await bcrypt.compare(String(password), row.password_hash))) {
    const f = failures.get(user.sub) ?? { count: 0, until: 0 };
    failures.set(user.sub, { count: f.count + 1, until: Date.now() + 10 * 60 * 1000 });
    throw new BackupDownloadError(403, '密碼不正確', 'BAD_PASSWORD');
  }
  failures.delete(user.sub);
}

// 只接受備份服務產生的檔名（不含路徑），並確認解析後仍在備份目錄內
export function resolveBackupFile(name, dir = BACKUP_DIR) {
  if (!BACKUP_FILE_RE.test(String(name ?? ''))) throw new BackupDownloadError(400, '檔名不正確');
  const full = path.resolve(dir, String(name));
  if (path.dirname(full) !== path.resolve(dir)) throw new BackupDownloadError(400, '檔名不正確');
  if (!fs.existsSync(full)) throw new BackupDownloadError(404, '找不到這個備份檔（可能已超過保留天數被清除）');
  return full;
}

// 每天檢查：超過 36 小時沒有成功備份、或備份服務沒在跑，通知管理員（每天最多一次，通知管道沒開則沒有作用）
let lastAlertDay = null;
export async function checkBackupHealth(pool) {
  try {
    const summary = await backupSummary(pool);
    if (summary.state === 'ok' || lastAlertDay === todayStr()) return summary;
    lastAlertDay = todayStr();
    const reasons = { workerDown: '備份服務沒有在執行', neverBacked: '還沒有任何成功的備份紀錄', stale: `已超過 ${STALE_HOURS} 小時沒有成功備份（最近一次：${summary.lastSuccessAt ?? '無'}）`, uploadFailed: '最近兩天上傳到 NAS 都失敗' };
    await sendNotification(pool, '備份異常提醒', `HR 系統備份需要處理：${summary.problems.map((p) => reasons[p]).join('；')}。請到「系統設定 → 備份」查看。`);
    return summary;
  } catch (error) { console.error('備份健康檢查失敗：', error.message); return null; }
}
