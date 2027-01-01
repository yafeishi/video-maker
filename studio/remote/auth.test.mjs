import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { clientAddress, loginLimiter } from './auth.mjs';

test('仅显式信任本机反代写入的单个 IP，超时回收限流桶并限制总量', () => {
  const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-connecting-ip': '192.0.2.3' } };
  assert.equal(clientAddress(req, ''), '127.0.0.1');
  assert.equal(clientAddress(req, 'CF-Connecting-IP'), '192.0.2.3');
  req.headers['cf-connecting-ip'] = '192.0.2.1,192.0.2.2';
  assert.equal(clientAddress(req, 'cf-connecting-ip'), '127.0.0.1');
  req.headers['cf-connecting-ip'] = 'fe80::1%eth0';
  assert.equal(clientAddress(req, 'cf-connecting-ip'), '127.0.0.1');
  req.socket.remoteAddress = '192.0.2.9';
  req.headers['cf-connecting-ip'] = '192.0.2.1';
  assert.equal(clientAddress(req, 'cf-connecting-ip'), '192.0.2.9');
  const accept = loginLimiter(2);
  for (let i = 0; i < 10; i++) assert.ok(accept('A', 10));
  assert.ok(!accept('A', 11));
  assert.ok(accept('B', 20));
  assert.ok(!accept('C', 30));
  assert.ok(accept('C', 60010));
  assert.ok(!accept('D', 60011));
  assert.ok(accept('D', 60020));
});

test('开发工作台仅允许本机访问，写入要求同源', async (t) => {
  const publicBind = spawnSync(process.execPath, ['studio/server.mjs', '--host', '0.0.0.0', '--port', '0'], {
    timeout: 5000,
  });
  assert.match(publicBind.stderr.toString(), /回环地址/);
  const child = spawn(process.execPath, ['studio/server.mjs', '--host', '127.0.0.1', '--port', '0']);
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
  });
  const url = (await once(child.stdout, 'data'))[0].toString().trim().split(' ').at(-1);
  const post = (headers) => fetch(url + '/api/unknown', { method: 'POST', headers });
  assert.equal((await fetch(url + '/')).status, 200);
  assert.equal((await fetch(url + '/', { headers: { 'x-forwarded-for': '192.0.2.1' } })).status, 403);
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ origin: 'https://example.org' })).status, 403);
  assert.equal((await post({ origin: url })).status, 404);
});
