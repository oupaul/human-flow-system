// 密碼登入的帳號輸入：除了完整 Email，也可以只輸入 @ 前面的部分（例如 wang@example.com 只輸入 wang）。
// 規則：
//   * 完整帳號（不分大小寫）永遠優先；輸入含 @ 就只做完整比對，不做簡稱
//   * 其次是管理員替帳號設定的「登入簡稱」（users.loginAlias，唯一，只比對啟用中的帳號）；再其次才是 @ 前面的部分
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
  const [byAlias] = await pool.execute('SELECT username FROM users WHERE active = TRUE AND loginAlias = ? LIMIT 1', [name.toLowerCase()]);
  if (byAlias[0]) return byAlias[0].username;
  const [rows] = await pool.execute(
    "SELECT username FROM users WHERE active = TRUE AND LOCATE('@', username) > 0 AND LOWER(SUBSTRING_INDEX(username, '@', 1)) = LOWER(?) LIMIT 2", [name]);
  return rows.length === 1 ? rows[0].username : name;
}

// ---- 登入簡稱的設定與檢查（管理員在帳號管理設定） ----
export class LoginAliasError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const ALIAS_RE = /^[a-z0-9][a-z0-9._-]{1,29}$/;

// 回傳正規化（小寫）後的簡稱，或 null（清除）。不合格就丟 LoginAliasError
export async function checkLoginAlias(pool, userId, input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const alias = raw.toLowerCase();
  if (!ALIAS_RE.test(alias)) throw new LoginAliasError(400, '登入簡稱只能用英文字母、數字、點、底線與減號，長度 2 到 30 個字元，且要以英文字母或數字開頭');
  const [sameName] = await pool.execute('SELECT id FROM users WHERE LOWER(username) = ? AND id <> ? LIMIT 1', [alias, userId]);
  if (sameName[0]) throw new LoginAliasError(409, '這個簡稱與其他帳號的完整帳號相同');
  const [sameAlias] = await pool.execute('SELECT id FROM users WHERE loginAlias = ? AND id <> ? LIMIT 1', [alias, userId]);
  if (sameAlias[0]) throw new LoginAliasError(409, '這個簡稱已經被其他帳號使用');
  // 別人 Email 的 @ 前面剛好是這個簡稱：設下去會讓對方不能再用簡稱登入，所以不允許
  const [local] = await pool.execute("SELECT username FROM users WHERE id <> ? AND LOCATE('@', username) > 0 AND LOWER(SUBSTRING_INDEX(username, '@', 1)) = ? LIMIT 1", [userId, alias]);
  if (local[0]) throw new LoginAliasError(409, `這個簡稱與其他帳號 Email 的 @ 前面部分相同（${local[0].username}），設定後對方就不能再用簡稱登入`);
  return alias;
}
