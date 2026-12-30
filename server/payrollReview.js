// 薪資覆核流程：製表人（人資）送審 → 指定的覆核人員核准（核准即鎖定）或退回。
// 製表與覆核必須是不同的人；待覆核期間整份試算凍結（不能重新產生、不能改加扣項、請假加班與考勤）。
// 沒有指定覆核人員時，維持原本的「直接鎖定」。
import { sendPersonal } from './notifications.js';

export class ReviewError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const DEFAULT_SIGN_LABELS = ['製表人', '覆核', '財務部', '副總經理', '董事長核准'];
const REVIEW_ROLES = ['admin', 'hr'];

export async function getReviewSettings(pool) {
  const [[row]] = await pool.query('SELECT reviewerEmployeeIds, signLabels, companyName FROM payroll_review_settings WHERE id = 1');
  const parse = (raw, fallback) => { try { const v = raw ? JSON.parse(raw) : fallback; return Array.isArray(v) ? v : fallback; } catch { return fallback; } };
  const ids = parse(row?.reviewerEmployeeIds, []).map(String);
  let reviewers = [];
  if (ids.length > 0) {
    const [people] = await pool.query(
      `SELECT e.employeeId, e.name, e.email, u.role, u.username FROM employees e LEFT JOIN users u ON u.employee_id = e.employeeId AND u.active = TRUE WHERE e.employeeId IN (?)`, [ids]);
    reviewers = ids.map((id) => people.find((p) => p.employeeId === id)).filter(Boolean)
      .map((p) => ({ employeeId: p.employeeId, name: p.name, email: p.email, username: p.username ?? null, role: p.role ?? null }));
  }
  const labels = parse(row?.signLabels, DEFAULT_SIGN_LABELS).map(String).filter(Boolean);
  return { reviewers, signLabels: labels.length > 0 ? labels : DEFAULT_SIGN_LABELS, companyName: row?.companyName ?? '' };
}

// 覆核人員必須有 admin 或 hr 的登入帳號（才能開啟薪資頁），最多 10 位
export async function saveReviewSettings(pool, body) {
  const ids = [...new Set((Array.isArray(body.reviewerEmployeeIds) ? body.reviewerEmployeeIds : []).map(String).filter(Boolean))];
  if (ids.length > 10) throw new ReviewError(400, '覆核人員最多 10 位');
  if (ids.length > 0) {
    const [people] = await pool.query(
      `SELECT e.employeeId, u.role FROM employees e JOIN users u ON u.employee_id = e.employeeId AND u.active = TRUE WHERE e.employeeId IN (?) AND e.active = TRUE`, [ids]);
    const ok = new Set(people.filter((p) => REVIEW_ROLES.includes(p.role)).map((p) => p.employeeId));
    const bad = ids.filter((id) => !ok.has(id));
    if (bad.length > 0) throw new ReviewError(400, `覆核人員必須是在職且有管理員或人資登入帳號的員工：${bad.join('、')}`);
  }
  const labels = (Array.isArray(body.signLabels) ? body.signLabels : []).map((l) => String(l).trim()).filter(Boolean);
  if (labels.length > 8 || labels.some((l) => l.length > 20)) throw new ReviewError(400, '簽核欄最多 8 個，每個名稱 20 字內');
  const companyName = String(body.companyName ?? '').trim().slice(0, 100);
  await pool.execute(
    `INSERT INTO payroll_review_settings (id, reviewerEmployeeIds, signLabels, companyName) VALUES (1, ?, ?, ?)
     ON DUPLICATE KEY UPDATE reviewerEmployeeIds = VALUES(reviewerEmployeeIds), signLabels = VALUES(signLabels), companyName = VALUES(companyName)`,
    [JSON.stringify(ids), JSON.stringify(labels.length > 0 ? labels : DEFAULT_SIGN_LABELS), companyName || null]
  );
}

const loadSnapshot = async (pool, month) => {
  const [rows] = await pool.execute('SELECT * FROM payroll_snapshots WHERE month = ?', [month]);
  if (!rows[0]) throw new ReviewError(404, '找不到該月份的快照');
  return rows[0];
};

const isReviewer = (settings, user) => !!user.employeeId && settings.reviewers.some((r) => r.employeeId === user.employeeId);
// 製表與覆核要不同人；例外：被指定為覆核人員的「管理員」（最高管理者）可以覆核自己送審的
const mayReviewOwn = (user) => user.role === 'admin';
const blockedAsSubmitter = (snapshot, user) => snapshot.submittedBy === user.username && !mayReviewOwn(user);

// 這位使用者對這份試算能做的事（畫面據此顯示按鈕）
export async function reviewAbilities(pool, snapshot, user) {
  const settings = await getReviewSettings(pool);
  const required = settings.reviewers.length > 0;
  const reviewer = isReviewer(settings, user);
  return {
    required,
    canSubmit: required && snapshot.status === 'draft',
    canWithdraw: snapshot.status === 'pending_review' && (user.role === 'admin' || snapshot.submittedBy === user.username),
    canReview: snapshot.status === 'pending_review' && reviewer && !blockedAsSubmitter(snapshot, user),
    isReviewer: reviewer,
    directLock: !required && snapshot.status === 'draft',
  };
}

export async function submitSnapshot(pool, month, user) {
  const settings = await getReviewSettings(pool);
  if (settings.reviewers.length === 0) throw new ReviewError(409, '尚未指定覆核人員，請直接鎖定，或先到「計薪規則」指定覆核人員');
  const snap = await loadSnapshot(pool, month);
  if (snap.status !== 'draft') throw new ReviewError(409, snap.status === 'locked' ? '該月份已經鎖定' : '該月份已經送審，等待覆核');
  if (!(snap.headcount > 0)) throw new ReviewError(400, '這個月份沒有任何員工的試算，無法送審');
  await pool.execute(
    `UPDATE payroll_snapshots SET status = 'pending_review', submittedBy = ?, submittedAt = NOW(), reviewedBy = NULL, reviewedAt = NULL, reviewNote = NULL, returnedBy = NULL, returnedAt = NULL, returnNote = NULL WHERE id = ?`,
    [user.username, snap.id]);
  const others = settings.reviewers.filter((r) => r.username !== user.username);
  const notified = await sendPersonal(pool, others.map((r) => r.email ?? r.username), `薪資待覆核：${month}`,
    `${user.username} 已送出 ${month} 的薪資試算，請登入系統到「人事成本」覆核（核准或退回）。`);
  return { notified, reviewers: others.length };
}

export async function withdrawSnapshot(pool, month, user) {
  const snap = await loadSnapshot(pool, month);
  if (snap.status !== 'pending_review') throw new ReviewError(409, '該月份目前不是待覆核狀態');
  if (user.role !== 'admin' && snap.submittedBy !== user.username) throw new ReviewError(403, '只有送審的人或管理員可以取消送審');
  await pool.execute(`UPDATE payroll_snapshots SET status = 'draft', submittedBy = NULL, submittedAt = NULL WHERE id = ?`, [snap.id]);
}

async function assertReviewer(pool, snap, user) {
  if (snap.status !== 'pending_review') throw new ReviewError(409, '該月份目前不是待覆核狀態');
  const settings = await getReviewSettings(pool);
  if (!isReviewer(settings, user)) throw new ReviewError(403, '您不是被指定的薪資覆核人員');
  if (blockedAsSubmitter(snap, user)) throw new ReviewError(403, '製表人與覆核人不能是同一個人');
}

export async function approveSnapshot(pool, month, user, note) {
  const snap = await loadSnapshot(pool, month);
  await assertReviewer(pool, snap, user);
  await pool.execute(
    `UPDATE payroll_snapshots SET status = 'locked', lockedAt = NOW(), lockedBy = ?, reviewedBy = ?, reviewedAt = NOW(), reviewNote = ? WHERE id = ?`,
    [user.username, user.username, String(note ?? '').trim().slice(0, 255) || null, snap.id]);
  await sendPersonal(pool, [snap.submittedBy], `薪資已覆核通過：${month}`, `${month} 的薪資已由 ${user.username} 覆核通過並鎖定，可以列印簽核並安排發放。`);
}

export async function returnSnapshot(pool, month, user, note) {
  const snap = await loadSnapshot(pool, month);
  await assertReviewer(pool, snap, user);
  const reason = String(note ?? '').trim();
  if (!reason) throw new ReviewError(400, '退回請填寫原因');
  await pool.execute(
    `UPDATE payroll_snapshots SET status = 'draft', returnedBy = ?, returnedAt = NOW(), returnNote = ?, submittedBy = NULL, submittedAt = NULL WHERE id = ?`,
    [user.username, reason.slice(0, 255), snap.id]);
  await sendPersonal(pool, [snap.submittedBy], `薪資被退回：${month}`, `${month} 的薪資被 ${user.username} 退回，原因：${reason}。請修正後重新送審。`);
}

// 把使用者帳號對應成員工姓名（列印簽核欄與畫面顯示用）
export async function nameOfUsers(pool, usernames) {
  const list = [...new Set(usernames.filter(Boolean))];
  if (list.length === 0) return {};
  const [rows] = await pool.query('SELECT u.username, e.name FROM users u LEFT JOIN employees e ON e.employeeId = u.employee_id WHERE u.username IN (?)', [list]);
  return Object.fromEntries(rows.map((r) => [r.username, r.name || r.username]));
}
