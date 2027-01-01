import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalized, price, grokModel } from './parameters.js';
import { grokStatus, checkGrokApproval } from './grok.mjs';
import { reviewStory } from './story.mjs';
import { continuation } from './recovery.mjs';
import { verify } from './output.mjs';

const params = normalized('clip', { model: grokModel });
const shots = [
  { visual: '窗台上有一盏灯', duration: 3 },
  { visual: '灯光渐亮', duration: 3 },
];
test('Grok 只允许网页可设置参数，不使用 Flow 点价，续作按语言计次', () => {
  assert.deepEqual(params, { model: grokModel, ratio: '9:16', size: '720p', seconds: 6, count: 1 });
  for (const bad of [{ source: '帧' }, { seconds: 8 }, { size: '360p' }, { count: 2 }, { ratio: '1:8' }])
    assert.throws(() => normalized('clip', { ...params, ...bad }, true));
  assert.equal(price(params), 0);
  assert.throws(() => checkGrokApproval(false, params, 1, { grokRuns: 1 }));
  assert.throws(() => checkGrokApproval(true, params, 1, { credits: 0 }));
  const item = {
    kind: 'puff',
    state: 'failed',
    params: normalized('puff', { model: grokModel }),
    confirmed: { revision: 'a' },
    plan: { revision: 'a', mode: 'sync', puff: true, shots, seconds: 10 },
  };
  assert.equal(reviewStory(item).grokRuns, 2);
  assert.equal(continuation(item, '').grokRuns, 2);
  item.parts = { zh: { restore: {} } };
  assert.equal(continuation(item, '').grokRuns, 1);
  item.plan.mode = 'dub';
  assert.equal(reviewStory(item).grokRuns, 1);
  assert.equal(continuation(item, '').grokRuns, 0);
  const now = Date.parse('2027-01-01T16:00:00Z');
  item.receipts = [{ at: now - 1 }, { at: now }];
  assert.equal(grokStatus({ items: [item], tasks: [] }, now).today, 1);
});
test('隔离模拟 Grok 生成后断网，原片取回不重投，保留 Flow 余额和画幅校验', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-test-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const id = 'clip-grok',
    origin = 'https://test.invalid',
    file = path.join(home, 'sample.mp4');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=704x1280:r=2:d=6',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    file,
  ]);
  await assert.rejects(verify(file, { ...params, model: 'Omni 1.2 Flash' }));
  await assert.rejects(verify(file, { ...params, size: '1080p' }));
  await assert.rejects(verify(file, { ...params, seconds: 15 }));
  fs.mkdirSync(path.join(home, 'films', id), { recursive: true });
  const mock = path.join(home, 'mock.cjs');
  fs.writeFileSync(
    mock,
    `#!/usr/bin/env node
 const fs=require('fs');
 const job=JSON.parse(Buffer.from(fs.readFileSync(0,'utf8').split('"')[1],'base64'));
 const signal=x=>console.log('STUDIO_EVENT '+JSON.stringify(x));
 if(job.type==='grokUsage')signal({ok:true,usage:{percent:37,plan:'SuperGrok Heavy',included:true}});
 else{
 fs.appendFileSync(__dirname+'/calls',JSON.stringify(job)+'\\n');
 if(!job.restore){
   signal({generated:1,ids:['asset'],actual:job.params,project:'grok',cost:0});
   signal({submitted:true,error:'disconnected'});
 }else{
   fs.copyFileSync(__dirname+'/sample.mp4',job.output);
   signal({ok:true,actual:job.params,cost:0});
 }
 }`,
    { mode: 0o700 },
  );
  const item = {
    id,
    kind: 'clip',
    params,
    owner: 'admin',
    state: 'draft',
    plan: { mode: 'clip', seconds: 6, revision: 'a', title: '风车', copy: '测试', shots },
  };
  const binding = { profile: 'private-test', identity: 'd'.repeat(64) };
  fs.writeFileSync(path.join(home, 'grok-binding.json'), JSON.stringify(binding));
  fs.writeFileSync(
    path.join(home, 'studio.json'),
    JSON.stringify({
      items: [item],
      users: [{ id: 'admin', groups: [] }],
      groups: [],
      tasks: [],
      sessions: [
        { id: 'admin', token: createHash('sha256').update('test').digest('hex'), until: Date.now() + 60000 },
      ],
      balance: { at: Date.now(), plan: 'PRO', credits: 9 },
    }),
  );
  const child = spawn(process.execPath, ['studio/remote/server.mjs'], {
    env: { ...process.env, EGO_BIN: mock, STUDIO_DATA: home, STUDIO_PUBLIC_PORT: '0', STUDIO_ORIGIN: origin },
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
  });
  const url = 'http://127.0.0.1:' + (await once(child.stdout, 'data'))[0].toString().trim().split(' ').at(-1);
  async function call(body, status = 200) {
    const r = await fetch(url + (body ? '/action' : '/data'), {
      method: body ? 'POST' : 'GET',
      headers: { origin, cookie: 'vm=test', 'content-type': 'application/json' },
      body: body && JSON.stringify({ id, ...body }),
    });
    const d = await r.json();
    assert.equal(r.status, status, d.error);
    return d;
  }
  async function idle() {
    for (let k = 0; k < 100; k++) {
      const d = await call();
      if (!d.items[0].pending) return d;
      await delay(40);
    }
    assert.fail('job timeout');
  }
  // Loading the dashboard must not start a browser job to poll subscription statistics.
  assert.ok((await call()).grok);
  await call({ op: 'refreshGrok' });
  await call({ op: 'inspect', revision: 'a', changes: item.plan });
  const draft = (await call()).items[0];
  const make = {
    op: 'make',
    confirm: true,
    revision: draft.plan.revision,
    ticket: draft.review.ticket,
    credits: 0,
  };
  await call(make, 400);
  await call({ ...make, grokRuns: 2 }, 400);
  await call({ ...make, grokRuns: 1 });
  const failed = await idle();
  assert.ok(failed.items[0].recoverable);
  assert.equal(failed.grok.today, 1);
  await call({ op: 'restore' });
  const result = await idle();
  assert.equal(result.items[0].state, 'done');
  assert.equal(result.grok.today, 1);
  assert.equal(result.balance.credits, 9);
  assert.ok(!result.balanceDirty);
  assert.equal(result.items[0].outputs[0].width, 704);
  assert.ok(!JSON.stringify(result).includes(binding.identity));
  const calls = fs
    .readFileSync(path.join(home, 'calls'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(calls.length, 2);
  assert.ok(calls.every((j) => j.type === 'grokVideo' && j.profile === binding.profile));
  assert.equal(calls[0].prompt, draft.review.prompts[0]);
  assert.ok(calls[0].approved);
  assert.ok(!calls[1].approved && calls[1].restore);
});
