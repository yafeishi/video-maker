import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { checkPin, isPin, pinVerifier } from './pin.mjs';

test('四位码区分身份、保留前导零，拒绝停用或重复绑定的码', () => {
  const secret = randomBytes(32);
  const admin = { id: 'admin', pin: pinVerifier('0101', secret) };
  const member = { id: 'member', pin: pinVerifier('0202', secret) };
  const db = { users: [admin, member] };
  assert.equal(isPin('101'), false);
  assert.equal(checkPin(db, '0101', secret, 'a').user, admin);
  assert.equal(checkPin(db, '0202', secret, 'a').user, member);
  assert.equal(checkPin(db, '0101', randomBytes(32), 'a').user, undefined);
  member.disabled = true;
  assert.equal(checkPin(db, '0202', secret, 'a').user, undefined);
  db.users.push({ id: 'third', pin: admin.pin });
  assert.equal(checkPin(db, '0101', secret, 'a').user, undefined);
});

test('短码限流在重启后继续生效，跨地址共享上限，到期自动恢复', () => {
  const secret = randomBytes(32);
  let db = { users: [{ id: 'admin', pin: pinVerifier('0101', secret) }] };
  for (let i = 0; i < 5; i++) checkPin(db, '0000', secret, 'a', 100);
  db = JSON.parse(JSON.stringify(db));
  assert.equal(checkPin(db, '0101', secret, 'a', 100).retry, 900);
  assert.equal(checkPin(db, '0101', secret, 'b', 100).user.id, 'admin');
  for (let i = 0; i < 7; i++) checkPin(db, '0000', secret, 'ip-' + i, 100);
  assert.equal(checkPin(db, '0101', secret, 'c', 100).retry, 900);
  assert.equal(checkPin(db, '0101', secret, 'a', 900100).user.id, 'admin');
});
