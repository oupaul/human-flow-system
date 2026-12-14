// 密碼登入的帳號輸入：除了完整 Email，也可以只輸入 @ 前面的部分（例如 wang@example.com 只輸入 wang）。
// 規則：
//   * 完整帳號（不分大小寫）永遠優先；輸入含 @ 就只做完整比對，不做簡稱
//   * 簡稱只比對「啟用中」的帳號，而且 @ 前面的部分剛好只對到一個帳號才採用；
//     有兩個以上相同簡稱（例如 a@x.com 與 a@y.com）就視為對不上，必須輸入完整 Email（不另外提示，避免洩漏有哪些帳號）
//   * 回傳「正式帳號名稱」，登入失敗鎖定、操作紀錄都用它，所以用簡稱或完整 Email 猜密碼會共用同一份失敗次數
//   * 只用相等比較（沒有 LIKE），輸入 % 或 _ 不會變成萬用字元
export async function resolveLoginName(pool, input) {
  const name = String(input ?? '').trim();
  if (!name) return name;
  const [exact] = await pool.execute('SELECT username FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1', [name]);
  if (exact[0]) return exact[0].username;
  if (name.includes('@')) return name;
  const [rows] = await pool.execute(
    "SELECT username FROM users WHERE active = TRUE AND LOCATE('@', username) > 0 AND LOWER(SUBSTRING_INDEX(username, '@', 1)) = LOWER(?) LIMIT 2", [name]);
  return rows.length === 1 ? rows[0].username : name;
}
