// 不需要資料庫的規則測試
import test from 'node:test';
import assert from 'node:assert/strict';
import { beginLoginAttempt, loginSucceeded } from '../loginGuard.js';
import { reviewBlock } from '../accessControl.js';
import { randomPassword } from '../passwords.js';
import { normalizeSmbConfig } from '../backupSettings.js';

const MIN = 60 * 1000;

test('登入：同帳號同 IP 錯 5 次鎖 15 分鐘，之後解鎖', () => {
  const t = 1_000_000;
  for (let i = 0; i < 5; i += 1) assert.equal(beginLoginAttempt('u1', '1.1.1.1', t).blocked, false);
  assert.equal(beginLoginAttempt('U1 ', '1.1.1.1', t + MIN).blocked, true);
  assert.equal(beginLoginAttempt('u1', '1.1.1.1', t + 16 * MIN).blocked, false);
});

test('登入：換 IP 猜同一帳號，累計 20 次也會鎖', () => {
  const t = 2_000_000;
  for (let i = 0; i < 20; i += 1) assert.equal(beginLoginAttempt('u2', `10.0.0.${i}`, t).blocked, false);
  assert.equal(beginLoginAttempt('u2', '10.0.1.1', t).blocked, true);
});

test('登入：同 IP 掃很多帳號，累計 30 次會鎖', () => {
  const t = 3_000_000;
  for (let i = 0; i < 30; i += 1) assert.equal(beginLoginAttempt(`scan${i}`, '9.9.9.9', t).blocked, false);
  assert.equal(beginLoginAttempt('scan-next', '9.9.9.9', t).blocked, true);
});

test('登入：成功後清除該帳號的失敗次數', () => {
  const t = 4_000_000;
  for (let i = 0; i < 4; i += 1) beginLoginAttempt('u3', '2.2.2.2', t);
  beginLoginAttempt('u3', '2.2.2.2', t);
  loginSucceeded('u3', '2.2.2.2');
  assert.equal(beginLoginAttempt('u3', '2.2.2.2', t).blocked, false);
});

test('審核規則', () => {
  const who = (role, employeeId, extra = {}) => ({ role, employeeId, department: 'A', gmId: 'GM', isGm: false, isDeputy: false, ...extra });
  const app = (employeeId, role = 'employee', department = 'A') => ({ employeeId, role, department });
  assert.equal(reviewBlock(who('admin', 'X'), app('X')), 'self');
  assert.equal(reviewBlock(who('hr', 'GM', { isGm: true }), app('GM', 'hr')), 'self');
  assert.equal(reviewBlock(who('hr', 'H'), app('GM')), 'gm_application');
  assert.equal(reviewBlock(who('admin', 'X'), app('GM')), null);
  assert.equal(reviewBlock(who('admin', 'X'), app('M', 'manager')), 'needs_gm');
  assert.equal(reviewBlock(who('hr', 'D', { isDeputy: true }), app('M', 'manager')), null);
  assert.equal(reviewBlock(who('hr', 'D', { isDeputy: true }), app('D', 'hr')), 'self');
  assert.equal(reviewBlock(who('admin', 'X', { gmId: null }), app('M', 'manager')), null);
  assert.equal(reviewBlock(who('hr', 'H', { gmId: null }), app('M', 'manager')), 'needs_admin');
  assert.equal(reviewBlock(who('manager', 'M'), app('E', 'employee', 'B')), 'other_department');
  assert.equal(reviewBlock(who('manager', 'M'), app('E')), null);
  assert.equal(reviewBlock(who('employee', 'E2'), app('E')), 'not_staff');
});

test('臨時密碼：12 碼、不含易混淆字元、不重複', () => {
  const set = new Set(Array.from({ length: 200 }, () => randomPassword()));
  assert.equal(set.size, 200);
  for (const p of set) assert.match(p, /^[A-HJ-NP-Za-km-z2-9]{12}$/);
});

test('SMB 設定：擋下可能被當成指令的字元', () => {
  const ok = normalizeSmbConfig({ smbHost: 'nas.local', smbShare: '/backup/', smbFolder: 'a\\b 中文', smbUsername: 'DOM\\user' });
  assert.deepEqual(ok, { smbHost: 'nas.local', smbShare: 'backup', smbFolder: 'a/b 中文', smbUsername: 'user', smbDomain: 'DOM' });
  for (const bad of [{ smbHost: '-L' }, { smbHost: 'a b' }, { smbShare: 'a;b' }, { smbFolder: '../x' }, { smbFolder: 'a"; !id' }, { smbUsername: 'a\nb' }]) {
    assert.throws(() => normalizeSmbConfig(bad), JSON.stringify(bad));
  }
});
