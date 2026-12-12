// 「今日使用者」：記錄每位使用者每天第一次與最後一次使用系統的時間、IP 與登入方式。
// 登入後每個 API 請求都會更新最後活動時間，但同一個人每分鐘最多寫一次（不增加資料庫負擔）。
// 只記「誰、何時、哪個 IP」，不記看了哪些頁面或資料；超過 90 天自動清除。只有 admin 看得到。

export const ACTIVITY_RETENTION_DAYS = 90;
export const ONLINE_WINDOW_MINUTES = 5;     // 最近 5 分鐘內有動作算「線上」
const WRITE_INTERVAL_MS = 60 * 1000;
// 前端自動定時呼叫的 API（沒有人在操作也會打），不能算成「使用中」
const PASSIVE_PATHS = new Set(['/api/settings/backup/summary', '/api/health']);
const lastWrite = new Map();  // 使用者 id → 上次寫入的時間

export async function ensureActivityTable(pool) {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS user_activity (
      userId INT NOT NULL,
      day DATE NOT NULL,
      username VARCHAR(100) NOT NULL,
      role VARCHAR(20) NULL,
      firstSeenAt DATETIME NOT NULL,
      lastSeenAt DATETIME NOT NULL,
      lastIp VARCHAR(64) NULL,
      via VARCHAR(10) NULL,
      PRIMARY KEY (userId, day),
      INDEX idx_user_activity_day (day)
    )`);
}

// 寫入失敗不影響主要操作；沒有等它完成
export function recordActivity(pool, user, ip, url) {
  try {
    if (!user?.sub || PASSIVE_PATHS.has(String(url ?? '').split('?')[0])) return;
    const now = Date.now();
    if (now - (lastWrite.get(user.sub) ?? 0) < WRITE_INTERVAL_MS) return;
    lastWrite.set(user.sub, now);
    pool.execute(
      `INSERT INTO user_activity (userId, day, username, role, firstSeenAt, lastSeenAt, lastIp, via) VALUES (?, CURDATE(), ?, ?, NOW(), NOW(), ?, ?)
       ON DUPLICATE KEY UPDATE lastSeenAt = NOW(), lastIp = VALUES(lastIp), role = VALUES(role), via = VALUES(via)`,
      [user.sub, String(user.username ?? '').slice(0, 100), user.role ?? null, String(ip ?? '').slice(0, 64) || null, user.via === 'sso' ? 'sso' : 'password'],
    ).catch((error) => console.error('記錄使用者活動失敗：', error.message));
  } catch (error) { console.error('記錄使用者活動失敗：', error.message); }
}

const todayStr = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });

export class ActivityError extends Error {}

export async function listActivity(pool, date) {
  const today = todayStr();
  const day = date ? String(date) : today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw new ActivityError('日期格式必須是 YYYY-MM-DD');
  if (day > today) throw new ActivityError('不能查詢未來的日期');
  const [rows] = await pool.execute(
    `SELECT a.userId, a.username, a.role, a.via, a.lastIp,
            DATE_FORMAT(a.firstSeenAt, '%H:%i') AS firstSeenAt, DATE_FORMAT(a.lastSeenAt, '%H:%i') AS lastSeenAt,
            TIMESTAMPDIFF(SECOND, a.lastSeenAt, NOW()) AS secondsAgo,
            e.name AS employeeName, e.employeeId, e.department
     FROM user_activity a
     LEFT JOIN users u ON u.id = a.userId
     LEFT JOIN employees e ON e.employeeId = u.employee_id
     WHERE a.day = ? ORDER BY a.lastSeenAt DESC`, [day]);
  const isToday = day === today;
  const people = rows.map((r) => ({
    userId: r.userId, username: r.username, role: r.role, via: r.via, ip: r.lastIp,
    name: r.employeeName ?? null, employeeId: r.employeeId ?? null, department: r.department ?? null,
    firstSeenAt: r.firstSeenAt, lastSeenAt: r.lastSeenAt,
    online: isToday && Number(r.secondsAgo) < ONLINE_WINDOW_MINUTES * 60,
  }));
  return { date: day, isToday, onlineWindowMinutes: ONLINE_WINDOW_MINUTES, retentionDays: ACTIVITY_RETENTION_DAYS, online: people.filter((p) => p.online).length, total: people.length, people };
}

export async function purgeOldActivity(pool) {
  await pool.execute('DELETE FROM user_activity WHERE day < DATE_SUB(CURDATE(), INTERVAL ? DAY)', [ACTIVITY_RETENTION_DAYS])
    .catch((error) => console.error('清理使用者活動紀錄失敗：', error.message));
}

export function registerActivityRoutes(api, { pool, requireRole }) {
  api.get('/settings/online-users', requireRole('admin'), async (req, res) => {
    try { res.json(await listActivity(pool, req.query.date)); }
    catch (error) {
      if (error instanceof ActivityError) return res.status(400).json({ error: error.message });
      console.error('取得今日使用者失敗：', error);
      res.status(500).json({ error: '取得今日使用者失敗' });
    }
  });
}
