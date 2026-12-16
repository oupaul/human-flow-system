// 背景工作的執行紀錄：每個定時工作跑完記一筆（最後執行時間、成功或失敗），系統狀態頁靠它看出「提醒有沒有在跑」。
// 紀錄本身失敗不能影響工作，所以這裡的錯誤一律只寫 log。
const clip = (s) => String(s ?? '').slice(0, 255) || null;

export async function registerJob(pool, name, label, intervalMinutes = null) {
  try {
    await pool.execute('INSERT INTO system_jobs (name, label, intervalMinutes) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), intervalMinutes = VALUES(intervalMinutes)', [name, label, intervalMinutes]);
  } catch (error) { console.error('[jobTracker] 登記工作失敗：', error.message); }
}

export async function recordRun(pool, name, { ok, error = null, durationMs = null }) {
  try {
    await pool.execute(
      `UPDATE system_jobs SET lastRunAt = NOW(), lastOk = ?, lastError = ?, lastDurationMs = ?, runCount = runCount + 1, failCount = failCount + ? WHERE name = ?`,
      [ok ? 1 : 0, ok ? null : clip(error), durationMs, ok ? 0 : 1, name]);
  } catch (error_) { console.error('[jobTracker] 記錄工作失敗：', error_.message); }
}

// 包住定時工作：登記、執行、記錄結果；工作丟出的錯誤會被接住（記為失敗），不會讓整個程序出事
export function trackJob(pool, name, label, intervalMinutes, fn) {
  const registered = registerJob(pool, name, label, intervalMinutes);
  return async () => {
    await registered;
    const started = Date.now();
    try { await fn(); await recordRun(pool, name, { ok: true, durationMs: Date.now() - started }); }
    catch (error) { console.error(`[job:${name}] 失敗：`, error?.message ?? error); await recordRun(pool, name, { ok: false, error: error?.message ?? String(error), durationMs: Date.now() - started }); }
  };
}

// 事件觸發的訊號（例如通知寄送成功或失敗）：沒有固定間隔
export async function recordSignal(pool, name, label, ok, error = null) {
  await registerJob(pool, name, label, null);
  await recordRun(pool, name, { ok, error });
}
