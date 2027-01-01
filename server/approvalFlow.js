// 可自訂的多層簽核。
//   流程＝申請類型＋條件＋依序的關卡。送出申請時挑第一條符合的流程，把關卡「複製」到該申請上，
//   之後修改流程不影響進行中的單。沒有任何流程符合時，沿用原本的審核規則（accessControl.js）。
//   * 任何關卡都不能由申請人自己簽
//   * 直屬主管不存在或不能簽時往上一層找，都找不到就交給最終簽核者
//   * 任一關退回即結束；全部通過才變成已核准（假期扣抵等動作只在這時發生）

import { AccessError, getApprovalConfig, loadApplicants, assertCanReview, reviewerName, annotateReviewable } from './accessControl.js';
import { KINDS, findApplication } from './applications.js';

export const STEP_TYPES = ['manager', 'hr', 'person', 'final'];
const MAX_STEPS = 6;
const ROLES = ['admin', 'hr', 'manager', 'employee'];

export async function ensureFlowSchema(pool) {
  await pool.execute('ALTER TABLE employees ADD COLUMN IF NOT EXISTS managerEmployeeId VARCHAR(50) NULL');
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS approval_flows (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      requestType VARCHAR(20) NOT NULL,
      leaveTypeId INT NULL,
      minAmount DECIMAL(6,1) NULL,
      maxAmount DECIMAL(6,1) NULL,
      department VARCHAR(255) NULL,
      applicantRole VARCHAR(20) NULL,
      priority INT NOT NULL DEFAULT 100,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      steps TEXT NOT NULL,
      updatedBy VARCHAR(100) NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS approval_steps (
      id INT AUTO_INCREMENT PRIMARY KEY,
      requestType VARCHAR(20) NOT NULL,
      requestId INT NOT NULL,
      stepNo INT NOT NULL,
      stepType VARCHAR(10) NOT NULL,
      approverIds TEXT NOT NULL,
      mode VARCHAR(3) NOT NULL DEFAULT 'any',
      status VARCHAR(10) NOT NULL DEFAULT 'waiting',
      approvals TEXT NULL,
      fallback BOOLEAN NOT NULL DEFAULT FALSE,
      flowName VARCHAR(100) NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_request_step (requestType, requestId, stepNo),
      INDEX idx_step_status (status)
    )`);
}

const json = (v, fallback) => { try { return v ? JSON.parse(v) : fallback; } catch { return fallback; } };
const stepRow = (r) => ({ ...r, approverIds: json(r.approverIds, []), approvals: json(r.approvals, []), fallback: !!r.fallback });

// 在職且有啟用帳號的員工（能登入簽核的人）
async function activeAccounts(pool) {
  const [rows] = await pool.execute(
    `SELECT e.employeeId, e.name, e.email, e.department, e.managerEmployeeId, u.role, u.username FROM employees e
     JOIN users u ON u.employee_id = e.employeeId AND u.active = TRUE WHERE e.active = TRUE`
  );
  return new Map(rows.map((r) => [r.employeeId, r]));
}

async function loadContext(pool) {
  const [accounts, config, [admins]] = await Promise.all([
    activeAccounts(pool),
    getApprovalConfig(pool),
    pool.execute("SELECT u.employee_id AS employeeId, u.username, e.email, e.name FROM users u LEFT JOIN employees e ON e.employeeId = u.employee_id WHERE u.role = 'admin' AND u.active = TRUE"),
  ]);
  return { accounts, config, admins };
}

// 這個關卡實際生效的類型：指定的人都離職了、或沒有任何 HR 時，交給最終簽核者
function effectiveType(step, applicantId, ctx) {
  if (step.stepType === 'manager' || step.stepType === 'person') {
    return step.approverIds.some((id) => id !== applicantId && ctx.accounts.has(id)) ? step.stepType : 'final';
  }
  if (step.stepType === 'hr') return [...ctx.accounts.values()].some((a) => a.role === 'hr' && a.employeeId !== applicantId) ? 'hr' : 'final';
  return 'final';
}

function isEligible(step, user, applicantId, ctx) {
  const self = !!user.employeeId && user.employeeId === applicantId;
  const type = effectiveType(step, applicantId, ctx);
  // 不能審核自己的申請；例外：最終簽核者（或尚未設定最終簽核者時的管理員）本人是「管理員」，沒有更高的人可簽，可以簽自己的
  if (self && (type !== 'final' || user.role !== 'admin' || (ctx.config.gmId && applicantId !== ctx.config.gmId))) return false;
  switch (type) {
    case 'manager':
    case 'person':
      return step.approverIds.includes(user.employeeId) && !step.approvals.some((a) => a.employeeId === user.employeeId);
    case 'hr':
      return user.role === 'hr';
    default: {
      const { gmId, deputyId, deputyActive } = ctx.config;
      if (gmId && applicantId !== gmId) return user.employeeId === gmId || (deputyActive && user.employeeId === deputyId);
      return user.role === 'admin';
    }
  }
}

// 畫面與通知用：這一關在等誰
function waitingFor(step, applicantId, ctx) {
  const type = effectiveType(step, applicantId, ctx);
  let people = [];
  if (type === 'manager' || type === 'person') {
    people = step.approverIds.filter((id) => id !== applicantId && !step.approvals.some((a) => a.employeeId === id)).map((id) => ctx.accounts.get(id)).filter(Boolean);
  } else if (type === 'hr') {
    people = [...ctx.accounts.values()].filter((a) => a.role === 'hr' && a.employeeId !== applicantId);
  } else {
    const { gmId, deputyId, deputyActive } = ctx.config;
    people = gmId && applicantId !== gmId
      ? [gmId, deputyActive ? deputyId : null].filter((id) => id && id !== applicantId).map((id) => ctx.accounts.get(id)).filter(Boolean)
      : ctx.admins;
  }
  return { type, names: people.map((p) => p.name || p.username), emails: people.map((p) => p.email || p.username).filter((v) => String(v).includes('@')) };
}

export function matchFlow(flows, { kind, leaveTypeId, amount, department, role }) {
  return flows.find((f) => f.active && f.requestType === kind
    && (f.leaveTypeId === null || Number(f.leaveTypeId) === Number(leaveTypeId))
    && (f.minAmount === null || (amount !== null && amount >= Number(f.minAmount)))
    && (f.maxAmount === null || (amount !== null && amount < Number(f.maxAmount)))
    && (!f.department || f.department === department)
    && (!f.applicantRole || f.applicantRole === role)) ?? null;
}

export function resolveSteps(flowSteps, applicant, ctx) {
  const usable = (id) => !!id && id !== applicant.employeeId && ctx.accounts.has(id);
  const resolved = [];
  for (const step of flowSteps) {
    let stepType = step.type;
    let approverIds = [];
    let fallback = false;
    if (stepType === 'manager') {
      // 直屬主管不能簽（離職、沒帳號、就是自己）時往上找
      const seen = new Set([applicant.employeeId]);
      let candidate = applicant.managerEmployeeId;
      while (candidate && !seen.has(candidate) && !usable(candidate)) {
        seen.add(candidate);
        candidate = ctx.accounts.get(candidate)?.managerEmployeeId ?? null;
      }
      if (usable(candidate)) approverIds = [candidate]; else fallback = true;
    } else if (stepType === 'person') {
      approverIds = (step.employeeIds ?? []).filter(usable);
      if (approverIds.length === 0) fallback = true;
    } else if (stepType === 'hr') {
      fallback = ![...ctx.accounts.values()].some((a) => a.role === 'hr' && a.employeeId !== applicant.employeeId);
    }
    if (fallback) stepType = 'final';
    const mode = stepType === 'person' && step.mode === 'all' && approverIds.length > 1 ? 'all' : 'any';
    const previous = resolved.at(-1);
    // 相鄰兩關是同一批人時只簽一次
    if (previous && previous.stepType === stepType && [...previous.approverIds].sort().join() === [...approverIds].sort().join()) continue;
    resolved.push({ stepType, approverIds, mode, fallback });
  }
  return resolved;
}

async function listFlows(pool) {
  const [rows] = await pool.execute('SELECT * FROM approval_flows ORDER BY priority, id');
  return rows.map((r) => ({ ...r, active: !!r.active, steps: json(r.steps, []), minAmount: r.minAmount === null ? null : Number(r.minAmount), maxAmount: r.maxAmount === null ? null : Number(r.maxAmount) }));
}

async function applicantOf(pool, employeeId) {
  const [rows] = await pool.execute('SELECT employeeId, name, department, managerEmployeeId FROM employees WHERE employeeId = ?', [employeeId]);
  const role = (await loadApplicants(pool, [employeeId])).get(employeeId)?.role ?? 'employee';
  return { ...(rows[0] ?? { employeeId }), role };
}

export function createApprovalEngine({ pool, appliers, notifyPending, notifyResult, cancelNotice }) {
  const locks = new Map(); // 同一張申請的簽核依序處理（本系統只有一個後端行程）
  const withLock = async (key, work) => {
    const previous = locks.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(work);
    locks.set(key, next);
    try { return await next; } finally { if (locks.get(key) === next) locks.delete(key); }
  };

  const stepsOf = async (kind, ids) => {
    const map = new Map();
    if (ids.length === 0) return map;
    const [rows] = await pool.query('SELECT * FROM approval_steps WHERE requestType = ? AND requestId IN (?) ORDER BY requestId, stepNo', [kind, ids]);
    for (const r of rows) {
      if (!map.has(r.requestId)) map.set(r.requestId, []);
      map.get(r.requestId).push(stepRow(r));
    }
    return map;
  };

  // 送出申請後呼叫：符合流程就建立關卡
  async function createFor(kind, id) {
    const application = await findApplication(pool, kind, id);
    if (!application) return false;
    const applicant = await applicantOf(pool, application.employeeId);
    const flow = matchFlow(await listFlows(pool), {
      kind, leaveTypeId: application.leaveTypeId, amount: KINDS[kind].amount(application), department: applicant.department, role: applicant.role,
    });
    if (!flow) return false;
    const steps = resolveSteps(flow.steps, applicant, await loadContext(pool));
    for (const [index, step] of steps.entries()) {
      await pool.execute(
        `INSERT INTO approval_steps (requestType, requestId, stepNo, stepType, approverIds, mode, status, fallback, flowName) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [kind, id, index + 1, step.stepType, JSON.stringify(step.approverIds), step.mode, index === 0 ? 'pending' : 'waiting', step.fallback, flow.name]
      );
    }
    return steps.length > 0;
  }

  // 目前這一關要通知誰；沒有流程回傳 null
  async function pendingApprovers(kind, id, applicantId) {
    const steps = (await stepsOf(kind, [id])).get(Number(id));
    const current = steps?.find((s) => s.status === 'pending');
    return current ? waitingFor(current, applicantId, await loadContext(pool)).emails : null;
  }

  const setStep = (step, status, approvals) => pool.execute('UPDATE approval_steps SET status = ?, approvals = ? WHERE id = ?', [status, JSON.stringify(approvals ?? step.approvals), step.id]);

  // 所有審核動作的入口。input: { status: 'approved'|'rejected', days?, reviewNote? }
  async function review(user, kind, id, input) {
    return withLock(`${kind}:${id}`, async () => {
      const application = await findApplication(pool, kind, id);
      if (!application) throw new AccessError('找不到該筆申請', 404, 'NOT_FOUND');
      if (application.status === 'cancelled') throw new AccessError('申請人已取消這筆申請，不能再審核', 409, 'CANCELLED');
      if (!['approved', 'rejected', 'pending'].includes(input.status)) throw new AccessError('審核動作不正確', 400, 'BAD_ACTION');
      const steps = (await stepsOf(kind, [application.id])).get(application.id) ?? [];
      const name = await reviewerName(pool, user);
      const finish = async (approver) => {
        await appliers[kind](id, { ...input, approver }, { user });
        if (input.status !== application.status) notifyResult(kind, id, approver);
        return { done: true, approver };
      };

      if (steps.length === 0) {
        await assertCanReview(pool, user, application.employeeId);
        return finish(name);
      }

      const ctx = await loadContext(pool);
      const [[me]] = await pool.execute('SELECT employee_id AS employeeId FROM users WHERE id = ?', [user.sub]);
      const actor = { employeeId: me?.employeeId ?? null, role: user.realRole ?? user.role };

      // 已經有結果的申請要改（取消核准）：限管理員或最後一關的簽核者
      if (application.status !== 'pending') {
        const last = { ...steps.at(-1), approvals: [] };
        if (actor.employeeId === application.employeeId || (actor.role !== 'admin' && !isEligible(last, actor, application.employeeId, ctx))) {
          throw new AccessError('只有最後一關的簽核者或管理員可以更改已完成的申請', 403, 'NOT_YOUR_STEP');
        }
        return finish(name);
      }
      if (input.status === 'pending') throw new AccessError('審核動作不正確', 400, 'BAD_ACTION');

      const current = steps.find((s) => s.status === 'pending');
      if (!current || !isEligible(current, actor, application.employeeId, ctx)) {
        const self = actor.employeeId === application.employeeId;
        throw new AccessError(self ? '不能審核自己的申請' : '目前這一關不是由您簽核', 403, self ? 'REVIEW_SELF' : 'NOT_YOUR_STEP');
      }
      const approvals = [...current.approvals, { employeeId: actor.employeeId, name, action: input.status, note: input.reviewNote || null, at: new Date().toISOString() }];

      if (input.status === 'rejected') {
        const result = await finish(name);
        await setStep(current, 'rejected', approvals);
        await pool.execute("UPDATE approval_steps SET status = 'skipped' WHERE requestType = ? AND requestId = ? AND status = 'waiting'", [kind, id]);
        return result;
      }

      // 會簽：指定的人全部簽完才過關
      if (current.mode === 'all') {
        const remaining = current.approverIds.filter((a) => a !== application.employeeId && ctx.accounts.has(a) && !approvals.some((x) => x.employeeId === a));
        if (remaining.length > 0) {
          await setStep(current, 'pending', approvals);
          return { done: false };
        }
      }
      const next = steps.find((s) => s.stepNo > current.stepNo && s.status === 'waiting');
      if (next) {
        await setStep(current, 'approved', approvals);
        await setStep(next, 'pending');
        notifyPending(kind, id);
        return { done: false };
      }
      // 最後一關：先做核准動作（可能因額度不足失敗），成功才把關卡標成通過
      const names = [...new Set([...steps.flatMap((s) => s.approvals), ...approvals].map((a) => a.name))].join('、');
      const result = await finish(names);
      await setStep(current, 'approved', approvals);
      return result;
    });
  }

  // 申請人取消自己還在等審的申請：只限本人、狀態仍是待審核，且沒有任何一關已有人簽過（含會簽的部分簽核）
  async function cancel(user, kind, id) {
    return withLock(`${kind}:${id}`, async () => {
      const application = await findApplication(pool, kind, id);
      if (!application) throw new AccessError('找不到該筆申請', 404, 'NOT_FOUND');
      if (!user.employeeId || application.employeeId !== user.employeeId) throw new AccessError('只能取消自己的申請', 403, 'CANCEL_NOT_OWNER');
      if (application.status !== 'pending') throw new AccessError('這筆申請已經有審核結果或已取消，無法再取消', 409, 'CANCEL_NOT_PENDING');
      const steps = (await stepsOf(kind, [application.id])).get(application.id) ?? [];
      if (steps.some((s) => s.approvals.length > 0 || s.status === 'approved')) throw new AccessError('已有簽核人處理過這筆申請，無法取消，請聯絡簽核人', 409, 'CANCEL_ALREADY_REVIEWED');
      const notice = await cancelNotice?.(kind, id);   // 要在關卡被跳過之前查出目前通知誰
      await pool.execute(`UPDATE ${KINDS[kind].table} SET status = 'cancelled' WHERE id = ? AND status = 'pending'`, [id]);
      await pool.execute("UPDATE approval_steps SET status = 'skipped' WHERE requestType = ? AND requestId = ? AND status IN ('pending', 'waiting')", [kind, id]);
      notice?.();
      return { done: true };
    });
  }

  // 申請清單：附上能不能審、目前第幾關在等誰
  async function annotate(user, kind, rows) {
    const base = await annotateReviewable(pool, user, rows);
    const map = await stepsOf(kind, rows.map((r) => r.id));
    const [[me]] = await pool.execute('SELECT employee_id AS employeeId FROM users WHERE id = ?', [user.sub]);
    const actor = { employeeId: me?.employeeId ?? null, role: user.realRole ?? user.role };
    // 本人的待審申請，而且還沒有任何一關被簽過，才能取消（後端 cancel 會再檢查一次）
    const withCancel = (row) => {
      const steps = map.get(row.id) ?? [];
      return { ...row, cancellable: row.status === 'pending' && !!actor.employeeId && row.employeeId === actor.employeeId && !steps.some((s) => s.approvals.length > 0 || s.status === 'approved') };
    };
    if (map.size === 0) return base.map(withCancel);
    const ctx = await loadContext(pool);
    return base.map((row) => {
      const steps = map.get(row.id);
      if (!steps) return withCancel(row);
      const current = steps.find((s) => s.status === 'pending');
      if (row.status === 'pending' && current) {
        const eligible = isEligible(current, actor, row.employeeId, ctx);
        const waiting = waitingFor(current, row.employeeId, ctx);
        return withCancel({
          ...row, reviewable: eligible,
          reviewBlock: eligible ? null : actor.employeeId === row.employeeId ? 'self' : 'not_your_step',
          approvalProgress: { stepNo: current.stepNo, total: steps.length, waitingType: waiting.type, waitingNames: waiting.names },
        });
      }
      const eligible = actor.employeeId !== row.employeeId && (actor.role === 'admin' || isEligible({ ...steps.at(-1), approvals: [] }, actor, row.employeeId, ctx));
      return withCancel({ ...row, reviewable: eligible, reviewBlock: eligible ? null : 'not_your_step' });
    });
  }

  // 等我簽的單（只含走流程的申請；任何角色都可能是簽核人）
  async function inbox(user) {
    const [rows] = await pool.execute("SELECT * FROM approval_steps WHERE status = 'pending' ORDER BY id LIMIT 500");
    if (rows.length === 0) return [];
    const ctx = await loadContext(pool);
    const actor = { employeeId: user.employeeId, role: user.realRole ?? user.role };
    const [totals] = await pool.query('SELECT requestType, requestId, COUNT(*) AS total FROM approval_steps WHERE requestId IN (?) GROUP BY requestType, requestId', [rows.map((r) => r.requestId)]);
    const items = [];
    for (const step of rows.map(stepRow)) {
      const application = await findApplication(pool, step.requestType, step.requestId);
      if (!application || application.status !== 'pending' || !isEligible(step, actor, application.employeeId, ctx)) continue;
      items.push({
        kind: step.requestType, id: step.requestId, employeeId: application.employeeId, name: application.name,
        summary: application.summary, reason: application.reason ?? '', days: application.days === undefined ? null : Number(application.days), leaveTypeCode: application.leaveTypeCode ?? null,
        hasAttachment: !!application.attachment, stepNo: step.stepNo, flowName: step.flowName,
        total: totals.find((t) => t.requestType === step.requestType && t.requestId === step.requestId)?.total ?? step.stepNo,
        previous: await pool.execute('SELECT approvals FROM approval_steps WHERE requestType = ? AND requestId = ? ORDER BY stepNo', [step.requestType, step.requestId])
          .then(([all]) => all.flatMap((r) => json(r.approvals, [])).map((a) => ({ name: a.name, note: a.note }))),
      });
    }
    return items;
  }

  // 是否為這張單任一關的簽核人（可查看附件）
  async function isStepApprover(user, kind, id, applicantId) {
    const steps = (await stepsOf(kind, [Number(id)])).get(Number(id));
    if (!steps || !user.employeeId) return false;
    const ctx = await loadContext(pool);
    const actor = { employeeId: user.employeeId, role: user.realRole ?? user.role };
    return steps.some((s) => s.approvals.some((a) => a.employeeId === actor.employeeId) || (s.status === 'pending' && isEligible(s, actor, applicantId, ctx)));
  }

  function parseFlow(body, accounts) {
    const bad = (m) => { throw new AccessError(m, 400, 'BAD_FLOW'); };
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 100) bad('請輸入流程名稱（100 字內）');
    if (!KINDS[body.requestType]) bad('申請類型不正確');
    const number = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 9999) bad('天數或時數條件必須是 0 以上的數字');
      return n;
    };
    const minAmount = body.requestType === 'correction' ? null : number(body.minAmount);
    const maxAmount = body.requestType === 'correction' ? null : number(body.maxAmount);
    if (minAmount !== null && maxAmount !== null && minAmount >= maxAmount) bad('條件下限必須小於上限');
    if (body.applicantRole && !ROLES.includes(body.applicantRole)) bad('角色不正確');
    if (!Array.isArray(body.steps) || body.steps.length < 1 || body.steps.length > MAX_STEPS) bad(`關卡需為 1 到 ${MAX_STEPS} 關`);
    const steps = body.steps.map((s) => {
      if (!STEP_TYPES.includes(s.type)) bad('關卡類型不正確');
      if (s.type !== 'person') return { type: s.type };
      const employeeIds = [...new Set(s.employeeIds ?? [])];
      if (employeeIds.length === 0 || employeeIds.some((e) => !accounts.has(e))) bad('指定人員必須是在職且有登入帳號的員工');
      return { type: 'person', employeeIds, mode: s.mode === 'all' ? 'all' : 'any' };
    });
    const priority = Number(body.priority ?? 100);
    if (!Number.isInteger(priority) || priority < 0 || priority > 10000) bad('順序需為 0 到 10000 的整數');
    return [name, body.requestType, body.requestType === 'leave' && body.leaveTypeId ? Number(body.leaveTypeId) : null, minAmount, maxAmount,
      body.department || null, body.applicantRole || null, priority, body.active !== false, JSON.stringify(steps)];
  }

  function registerRoutes(api, { requireRole }) {
    const adminOnly = requireRole('admin');
    const fail = (res, error, fallback) => {
      if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
      console.error(fallback, error);
      return res.status(500).json({ error: fallback });
    };

    api.get('/approval-flows', adminOnly, async (req, res) => {
      try {
        const accounts = await activeAccounts(pool);
        res.json({ flows: await listFlows(pool), people: [...accounts.values()].map((a) => ({ employeeId: a.employeeId, name: a.name, department: a.department, role: a.role })) });
      } catch (error) { fail(res, error, '取得簽核流程失敗'); }
    });
    api.post('/approval-flows', adminOnly, async (req, res) => {
      try {
        const values = parseFlow(req.body, await activeAccounts(pool));
        const [r] = await pool.execute(
          `INSERT INTO approval_flows (name, requestType, leaveTypeId, minAmount, maxAmount, department, applicantRole, priority, active, steps, updatedBy)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...values, req.user.username]);
        res.status(201).json({ id: r.insertId, message: '簽核流程已建立' });
      } catch (error) { fail(res, error, '建立簽核流程失敗'); }
    });
    api.put('/approval-flows/:id', adminOnly, async (req, res) => {
      try {
        const values = parseFlow(req.body, await activeAccounts(pool));
        const [r] = await pool.execute(
          `UPDATE approval_flows SET name = ?, requestType = ?, leaveTypeId = ?, minAmount = ?, maxAmount = ?, department = ?, applicantRole = ?, priority = ?, active = ?, steps = ?, updatedBy = ?
           WHERE id = ?`, [...values, req.user.username, req.params.id]);
        if (r.affectedRows === 0) return res.status(404).json({ error: '找不到該簽核流程' });
        res.json({ message: '簽核流程已更新' });
      } catch (error) { fail(res, error, '更新簽核流程失敗'); }
    });
    api.delete('/approval-flows/:id', adminOnly, async (req, res) => {
      try {
        await pool.execute('DELETE FROM approval_flows WHERE id = ?', [req.params.id]);
        res.json({ message: '簽核流程已刪除（進行中的申請不受影響）' });
      } catch (error) { fail(res, error, '刪除簽核流程失敗'); }
    });
    // 試算：這位員工送出這樣的申請會經過誰
    api.post('/approval-flows/preview', adminOnly, async (req, res) => {
      try {
        const { employeeId, requestType, leaveTypeId, amount } = req.body;
        if (!KINDS[requestType]) return res.status(400).json({ error: '申請類型不正確' });
        const applicant = await applicantOf(pool, employeeId);
        if (!applicant.name) return res.status(404).json({ error: '找不到該員工' });
        const flow = matchFlow(await listFlows(pool), {
          kind: requestType, leaveTypeId: leaveTypeId || null, department: applicant.department, role: applicant.role,
          amount: requestType === 'correction' || amount === '' || amount === undefined || amount === null ? null : Number(amount),
        });
        if (!flow) return res.json({ flowName: null, steps: [] });
        const ctx = await loadContext(pool);
        res.json({
          flowName: flow.name,
          steps: resolveSteps(flow.steps, applicant, ctx).map((s) => {
            const w = waitingFor({ ...s, approvals: [] }, applicant.employeeId, ctx);
            return { type: w.type, names: w.names, mode: s.mode, fallback: s.fallback };
          }),
        });
      } catch (error) { fail(res, error, '試算簽核流程失敗'); }
    });

    api.get('/approvals/pending', async (req, res) => {
      try {
        res.locals.unscoped = true; // 流程指定的簽核人可能在其他部門
        res.json(await inbox(req.user));
      } catch (error) { fail(res, error, '取得待簽清單失敗'); }
    });
    api.post('/approvals/:kind/:id/cancel', async (req, res) => {
      try {
        const { kind, id } = req.params;
        if (!KINDS[kind]) return res.status(404).json({ error: '找不到該筆申請' });
        await cancel(req.user, kind, Number(id));
        res.json({ message: '申請已取消' });
      } catch (error) { fail(res, error, '取消申請失敗'); }
    });
    api.post('/approvals/:kind/:id', async (req, res) => {
      try {
        const { kind, id } = req.params;
        if (!KINDS[kind]) return res.status(404).json({ error: '找不到該筆申請' });
        const steps = (await stepsOf(kind, [Number(id)])).get(Number(id));
        if (!steps) return res.status(404).json({ error: '找不到該筆申請' }); // 沒走流程的單用原本的審核畫面
        const status = req.body.action === 'approve' ? 'approved' : req.body.action === 'reject' ? 'rejected' : null;
        const result = await review(req.user, kind, Number(id), { status, reviewNote: req.body.note, days: req.body.days });
        res.json({ done: result.done, message: status === 'rejected' ? '已退回' : result.done ? '已核准' : '已核准本關，送下一關' });
      } catch (error) { fail(res, error, '審核失敗'); }
    });
  }

  return { createFor, review, cancel, annotate, inbox, pendingApprovers, isStepApprover, registerRoutes };
}
