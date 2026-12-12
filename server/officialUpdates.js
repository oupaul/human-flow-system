// 官方費率與投保級距的「待更新」狀態：每日檢查發現有新版本時記下來（不管通知過沒有），匯入後清掉；
// 畫面上的提示與月結檢查都讀這份，不必每次再去連官方網站。存在 official_sync_state（鍵：pending:rates、pending:brackets、checked:rates、checked:brackets）。
// 狀態表由各處共用；這裡也確保它存在（IF NOT EXISTS，重複執行沒有影響），不依賴啟動時的建立順序
const ensure = (pool) => pool.execute(`CREATE TABLE IF NOT EXISTS official_sync_state (
  syncKey VARCHAR(60) PRIMARY KEY,
  value VARCHAR(100) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
)`);
const upsert = async (pool, key, value) => {
  await ensure(pool);
  return pool.execute('INSERT INTO official_sync_state (syncKey, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [key, String(value).slice(0, 100)]);
};

// list：[{ id, effectiveDate }]；沒有就清掉
export async function setPending(pool, kind, list) {
  await ensure(pool);
  if (list.length === 0) await pool.execute('DELETE FROM official_sync_state WHERE syncKey = ?', [`pending:${kind}`]);
  else await upsert(pool, `pending:${kind}`, list.map((p) => `${p.id}@${p.effectiveDate}`).join(';'));
}
export async function clearPending(pool, kind) {
  await ensure(pool);
  await pool.execute('DELETE FROM official_sync_state WHERE syncKey = ?', [`pending:${kind}`]);
}
// 這一輪檢查順利完成（沒有任何一項連線失敗）就記下時間，用來判斷「今年的官方資料確認過了沒有」
export async function markChecked(pool, kind) {
  await upsert(pool, `checked:${kind}`, new Date().toISOString());
}

export async function getOfficialPending(pool) {
  await ensure(pool);
  const [rows] = await pool.query("SELECT syncKey, value FROM official_sync_state WHERE syncKey LIKE 'pending:%' OR syncKey LIKE 'checked:%'");
  const by = new Map(rows.map((r) => [r.syncKey, r.value]));
  const parse = (v) => (v ? v.split(';').map((s) => { const [id, effectiveDate] = s.split('@'); return { id, effectiveDate }; }) : []);
  return {
    rates: parse(by.get('pending:rates')), brackets: parse(by.get('pending:brackets')),
    ratesCheckedAt: by.get('checked:rates') ?? null, bracketsCheckedAt: by.get('checked:brackets') ?? null,
  };
}
