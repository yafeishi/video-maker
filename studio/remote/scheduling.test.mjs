import { createHash } from 'node:crypto';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { inspect } from './inspect.mjs';
import { savePlan, read } from '../creator/plan.mjs';
import { grokModel } from './parameters.js';
import { quota } from './quota.mjs';
import { firstAvailable, compact, persistence } from './scheduling.mjs';

test('口播、Flow、Grok 任务独立调度，同一浏览器资料串行且发布不可插队', () => {
  const db = {
    items: [
      { id: 'a', kind: 'cards' },
      { id: 'b', kind: 'image' },
      { id: 'c', kind: 'clip', params: { model: grokModel } },
    ],
    tasks: [
      { item: 'a', action: 'build' },
      { item: 'b', action: 'restore' },
      { item: 'c', action: 'clip' },
      { item: 'b', action: 'post', account: { profile: 'paofu' } },
    ].map((t) => ({ ...t, state: 'waiting' })),
  };
  const busy = new Set();
  for (const resource of ['local:render', 'profile:paofu', 'profile:default']) {
    assert.equal(firstAvailable(db, busy, 'default').resource, resource);
    busy.add(resource);
  }
  assert.equal(firstAvailable(db, busy, 'default'), undefined);
  busy.delete('profile:default');
  assert.equal(firstAvailable(db, busy, 'paofu'), undefined);
});
test('清理只淘汰旧成功任务和过期会话，连续用图的重置时间保持不变', () => {
  const now = Date.now(),
    db = {
      sessions: [{ until: now }, { until: now + 10 }],
      tasks: [
        { action: 'post', state: 'done' },
        { state: 'unknown' },
        { state: 'failed' },
        { state: 'running' },
        ...Array.from({ length: 540 }, () => ({ state: 'done', action: 'image' })),
      ],
      usage: Array.from({ length: 190 }, (_, i) => ({ pool: '1K', count: 1, at: now - i * 7 * 3600000 })),
    };
  const before = quota(db, now);
  compact(db, now);
  assert.deepEqual(quota(db, now), before);
  assert.ok(db.usage.length < 120);
  assert.equal(db.sessions.length, 1);
  assert.equal(db.tasks.length, 504);
  assert.equal(db.tasks[0].action, 'post');
});
test('进度合并写盘，关键提交立即持久化并取消延迟写入', async () => {
  const writes = [],
    db = { sessions: [], usage: [], tasks: [] };
  const { persist, progress } = persistence(db, (d) => writes.push(d.step), 10);
  for (let i = 0; i < 30; i++) {
    db.step = i;
    progress();
  }
  assert.deepEqual(writes, []);
  await wait(35);
  assert.deepEqual(writes, [29]);
  progress();
  db.step = 'receipt';
  persist();
  assert.deepEqual(writes, [29, 'receipt']);
  await wait(25);
  assert.equal(writes.length, 2);
});
test('巡检仅检查入口和登录，失败不泄露平台内容，忙时不启动', async () => {
  const jobs = [],
    db = {
      tasks: [],
      groups: [
        {
          profile: 'paofu',
          dy: 'sample',
          yt: 'sample',
          dyHome: 'https://www.douyin.com/user/MS4abcdefghijk',
          channel: 'UC' + 'a'.repeat(22),
        },
      ],
    };
  const results = await inspect(db, { profile: 'default', identity: 'fixture' }, async (job) => {
    jobs.push(job);
    if (job.type === 'dy') throw Error('private');
  });
  assert.deepEqual(
    jobs.map((j) => j.type),
    ['quota', 'grokUsage', 'dy', 'yt'],
  );
  assert.ok(jobs.every((j) => j.inspectOnly && !j.input && !j.prompt && !j.approved));
  assert.ok(!JSON.stringify(results).includes('private'));
  assert.notEqual(results[2][1], '正常');
  db.tasks.push({ state: 'waiting' });
  await assert.rejects(() => inspect(db, null, async () => jobs.push('invalid')), /空闲/);
  assert.equal(jobs.length, 4);
});
test('成员的空水印保存、重新编辑后仍为空，管理员沿用默认水印', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-'));
  t.after(() => fs.rmSync(temp, { force: true, recursive: true }));
  const input = {
    mode: 'cards',
    topic: '测试',
    platform: '抖音',
    seconds: 15,
    title: '测试',
    copy: '测试',
    shots: [7, 8].map((duration) => ({ zh: '口播', visual: '画面', duration })),
  };
  const create = (mark) => path.join(temp, path.basename(savePlan(process.cwd(), null, input, temp, mark)));
  const film = create('');
  const brief = () => read(path.join(film, 'brief.json'));
  assert.equal(brief().watermark, '');
  savePlan(process.cwd(), film, read(path.join(film, 'creator.json')));
  assert.equal(brief().watermark, '');
  assert.ok(read(path.join(create(), 'brief.json')).watermark);
});

test('旧队列中缺失作品或账号的任务单独失败，后续任务仍可处理', { timeout: 7000 }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-queue-'));
  const file = path.join(home, 'studio.json');
  const tasks = [
    { item: 'missing', action: 'build' },
    { item: 'ok', action: 'post' },
    { item: 'ok', action: 'image', actor: 'revoked' },
  ].map((t) => ({ ...t, state: 'waiting' }));
  fs.writeFileSync(
    file,
    JSON.stringify({
      users: [{ id: 'admin', groups: [] }],
      sessions: [
        {
          id: 'admin',
          until: Date.now() + 60000,
          token: createHash('sha256').update('fixture').digest('hex'),
        },
      ],
      groups: [],
      items: [{ id: 'ok' }],
      balance: { at: Date.now() },
      tasks,
    }),
  );
  const child = spawn(process.execPath, ['studio/remote/server.mjs'], {
    env: { ...process.env, STUDIO_DATA: home, STUDIO_PUBLIC_PORT: '0', EGO_BIN: '/usr/bin/false' },
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    fs.rmSync(home, { force: true, recursive: true });
  });
  const line = (await once(child.stdout, 'data'))[0].toString().trim();
  for (let i = 0; i < 100 && read(file).tasks.some((t) => t.state === 'waiting'); i++) await wait(20);
  assert.deepEqual(
    read(file).tasks.map((t) => t.state),
    ['failed', 'failed', 'failed'],
  );
  const url = 'http://127.0.0.1:' + line.split(' ').at(-1) + '/data';
  assert.equal((await fetch(url)).status, 401);
  const response = await fetch(url, { headers: { cookie: 'vm=fixture' } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).items[0].posts[0].state, 'failed');
});
