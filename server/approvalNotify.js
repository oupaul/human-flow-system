// 簽核相關的個人通知：新申請通知簽核者、審核結果通知申請人、逾期未簽的每日提醒。
// 個人信件要在「系統設定 → 通知」開啟並設定 SMTP 才會寄；寄信失敗只記 log，不影響申請與審核。

import { sendPersonal, sendNotification } from './notifications.js';
import { getApprovalConfig, loadApplicants, reviewBlock } from './accessControl.js';
import { KINDS, findApplication } from './applications.js';

const STATUS_LABEL = { approved: '已核准', rejected: '已退回', pending: '改回待審核', cancelled: '已取消' };
const FOOTER = '\n\n請登入 HR 系統查看。（系統自動寄出，請勿回覆）';

// 該通知哪些簽核者：只挑「有權限審這個人」的人，並依 同部門主管 → HR → 管理員 的順序取第一組，避免全部轟炸
export async function reviewerRecipients(pool, applicantEmployeeId) {
  const config = await getApprovalConfig(pool);
  const applicant = (await loadApplicants(pool, [applicantEmployeeId])).get(applicantEmployeeId);
  const [accounts] = await pool.execute(
    `SELECT u.role, u.username, e.employeeId, e.email, e.department FROM users u
     LEFT JOIN employees e ON e.employeeId = u.employee_id
     WHERE u.active = TRUE AND u.role IN ('admin', 'hr', 'manager') AND (e.id IS NULL OR e.active = TRUE)`
  );
  const eligible = accounts.filter((a) => !reviewBlock({
    role: a.role, employeeId: a.employeeId, department: a.department, gmId: config.gmId,
    isGm: !!config.gmId && a.employeeId === config.gmId, isDeputy: config.deputyActive && a.employeeId === config.deputyId,
  }, applicant));
  const special = applicant.role === 'admin' || applicant.role === 'manager' || applicantEmployeeId === config.gmId;
  let chosen = eligible;
  if (!special) {
    const managers = eligible.filter((a) => a.role === 'manager' && a.department === applicant.department);
    const hr = eligible.filter((a) => a.role === 'hr');
    chosen = managers.length ? managers : hr.length ? hr : eligible.filter((a) => a.role === 'admin');
  }
  return [...new Set(chosen.map((a) => a.email || a.username).filter((v) => String(v).includes('@')))];
}

// 走簽核流程的單通知目前那一關的人；其他沿用原本規則
let flowApprovers = async () => null;
export const setFlowApprovers = (lookup) => { flowApprovers = lookup; };
const recipientsFor = async (pool, kind, item) => (await flowApprovers(kind, item.id, item.employeeId)) ?? reviewerRecipients(pool, item.employeeId);

const safely = (task) => task().catch((error) => console.error('[簽核通知] 發送失敗：', error.message));

export function notifyPending(pool, kind, id) {
  return safely(async () => {
    const item = await findApplication(pool, kind, id);
    if (!item) return;
    const { label } = KINDS[kind];
    await sendPersonal(pool, await recipientsFor(pool, kind, item), `待簽核：${item.name} 的${label}申請`,
      `${item.name}（${item.employeeId}）送出${label}申請：\n${item.summary}${FOOTER}`);
  });
}

// 申請人取消待審的申請：通知目前該簽的人不用再處理。要在關卡被跳過之前呼叫，回傳「取消成功後才寄」的函式
export async function cancelNotice(pool, kind, id) {
  try {
    const item = await findApplication(pool, kind, id);
    if (!item) return null;
    const recipients = await recipientsFor(pool, kind, item);
    const { label } = KINDS[kind];
    return () => safely(() => sendPersonal(pool, recipients, `已取消：${item.name} 的${label}申請`,
      `${item.name}（${item.employeeId}）已取消${label}申請，不需要再簽核：\n${item.summary}${FOOTER}`));
  } catch (error) {
    console.error('[簽核通知] 取消通知準備失敗：', error.message);
    return null;
  }
}

export function notifyResult(pool, kind, id, reviewer) {
  return safely(async () => {
    const item = await findApplication(pool, kind, id);
    if (!item) return;
    const { label } = KINDS[kind];
    const result = STATUS_LABEL[item.status] ?? item.status;
    await sendPersonal(pool, [item.email], `${label}申請${result}`,
      `${item.name} 您好，\n您的${label}申請${result}。\n${item.summary}\n審核者：${reviewer}${item.reviewNote ? `\n審核備註：${item.reviewNote}` : ''}${FOOTER}`);
  });
}

// 超過設定天數仍待審核的申請：每天上午 9 點後提醒一次（寄給簽核者，並在 HR 通知管道發一則彙整）
export async function runOverdueReminders(pool) {
  try {
    await pool.execute('INSERT IGNORE INTO approval_settings (id) VALUES (1)');
    const [[state]] = await pool.query(
      'SELECT reminderDays, IFNULL(lastReminderDate = CURDATE(), 0) AS sentToday, HOUR(NOW()) AS hour FROM approval_settings WHERE id = 1'
    );
    const days = Number(state.reminderDays);
    if (days <= 0 || Number(state.sentToday) || state.hour < 9) return 0;
    await pool.execute('UPDATE approval_settings SET lastReminderDate = CURDATE() WHERE id = 1');

    const overdue = [];
    for (const [kind, { sql, label }] of Object.entries(KINDS)) {
      const [rows] = await pool.query(`${sql} WHERE a.status = 'pending' AND a.created_at <= NOW() - INTERVAL ? DAY ORDER BY a.created_at`, [days]);
      overdue.push(...rows.map((r) => ({ ...r, kind, label })));
    }
    if (overdue.length === 0) return 0;

    const line = (i) => `${i.label}　${i.name}（${i.employeeId}）${i.summary}`;
    const perReviewer = new Map();
    for (const item of overdue) {
      for (const email of await recipientsFor(pool, item.kind, item)) {
        if (!perReviewer.has(email)) perReviewer.set(email, []);
        perReviewer.get(email).push(line(item));
      }
    }
    for (const [email, lines] of perReviewer) {
      await sendPersonal(pool, [email], `提醒：${lines.length} 筆申請超過 ${days} 天未簽核`, `${lines.join('\n')}${FOOTER}`);
    }
    await sendNotification(pool, '逾期未簽核提醒', `以下 ${overdue.length} 筆申請超過 ${days} 天尚未審核：\n${overdue.map(line).join('\n')}`);
    return overdue.length;
  } catch (error) {
    console.error('[簽核通知] 逾期提醒失敗：', error.message);
    return 0;
  }
}
