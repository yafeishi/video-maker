import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { savePlan, validate } from '../creator/plan.mjs';
import { normalized } from './parameters.js';
import { reviewStory } from './story.mjs';
import { douyinHome, workLink } from './accounts.mjs';
import { copyVoices } from './recovery.mjs';
const plan = {
  mode: 'sync',
  topic: '比熊',
  title: '测试',
  copy: '测试',
  titleEn: 'test',
  copyEn: 'test',
  seconds: 8,
  shots: [
    { duration: 4, speaker: '爸爸', zh: '为什么？', en: 'why?', visual: '室内远景' },
    {
      duration: 4,
      speaker: '泡芙',
      zh: '答',
      en: 'hello!',
      visual: '户外背影',
      camera: '固定机位，缓慢推进',
    },
  ],
};
const chan = (c) => 'UC' + c.repeat(22);
const target = {
  id: 'puff',
  label: '组一',
  profile: 'one',
  dy: '小狗',
  dyHome: 'https://www.douyin.com/user/MS4w123456789012',
  yt: '同名频道',
  channel: chan('A'),
};
const origin = 'https://studio.test';
const mockSource = `#!/usr/bin/env node
const fs=require('fs'), job=JSON.parse(Buffer.from(fs.readFileSync(0,'utf8').split('"')[1],'base64'));
const signal=o=>console.log('STUDIO_EVENT '+JSON.stringify(o));
const type=job.restore?'restore':job.id.endsWith('-zh')?'zh':job.id.endsWith('-en')?'en':job.type;
const calls=__dirname+'/calls';
fs.appendFileSync(calls,type+'\\n');
const n=fs.readFileSync(calls,'utf8').split('\\n').filter(x=>x===type).length;
if(type==='quota')signal({ok:true,plan:'PRO',credits:100});
else if(type==='dy')signal({ok:true,receipt:'1234567890123456789'});
else if(type==='yt')signal({error:'mock',submitted:n>1});
else if(type==='en'&&n===1)signal({error:'before submission',submitted:false});
else if(type==='video')signal({error:'unknown',submitted:true});
else {
  if(!job.restore)signal({generated:1,ids:['0'],project:'project-'+type,actual:job.params,cost:24});
  if(type==='en')signal({error:'download',submitted:true});
  else {
    fs.copyFileSync(__dirname+'/mock.mp4',job.output);
    signal({ok:true,actual:job.params,cost:24});
  }
}
`;
async function launch(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-cont-')),
    files = path.join(home, 'films'),
    db = path.join(home, 'studio.json');
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(files);
  const id = path.basename(savePlan(process.cwd(), null, plan, files)),
    dir = path.join(files, id),
    read = (f) => JSON.parse(fs.readFileSync(f));
  const item = {
    id,
    kind: 'puff',
    created: Date.now(),
    owner: 'admin',
    plan: read(path.join(dir, 'creator.json')),
    state: 'draft',
    params: normalized('puff', { seconds: 8 }),
  };
  const published = {
    id: 'clip-ok',
    kind: 'clip',
    state: 'approved',
    owner: 'admin',
    completed: true,
    title: 'test',
    plan: { title: 'test', copy: 'copy' },
    params: normalized('clip'),
    outputs: [{ format: 'mp4' }],
    pick: 0,
  };
  fs.mkdirSync(path.join(files, published.id));
  fs.writeFileSync(path.join(files, published.id, 'result-0.mp4'), 'mock');
  const interrupted = {
    id: 'image-stuck',
    kind: 'image',
    state: 'making',
    parent: 'clip-test',
    owner: 'admin',
    params: normalized('image'),
  };
  const draft = {
    id: 'clip-test',
    kind: 'clip',
    state: 'draft',
    owner: 'admin',
    plan: {
      mode: 'clip',
      seconds: 8,
      revision: 'r',
      shots: [
        { visual: 'one', duration: 4 },
        { visual: 'two', duration: 4 },
      ],
    },
    params: normalized('clip'),
    testId: interrupted.id,
  };
  draft.review = { ...reviewStory(draft), ticket: 'ticket' };
  fs.mkdirSync(path.join(files, draft.id));
  fs.writeFileSync(
    db,
    JSON.stringify({
      users: [{ id: 'admin', name: 'admin', groups: ['puff'] }],
      sessions: [
        { id: 'admin', token: createHash('sha256').update('test').digest('hex'), until: Date.now() + 60000 },
      ],
      items: [item, published, interrupted, draft],
      tasks: [
        {
          action: 'image',
          actor: 'admin',
          item: interrupted.id,
          state: 'running',
          params: interrupted.params,
        },
      ],
      groups: [target],
      balance: { at: Date.now(), credits: 100, plan: 'PRO' },
    }),
  );
  const mock = path.join(home, 'fake.cjs');
  fs.writeFileSync(mock, mockSource, { mode: 0o700 });
  const child = spawn(process.execPath, ['studio/remote/server.mjs'], {
    env: {
      ...process.env,
      STUDIO_DATA: home,
      STUDIO_ORIGIN: origin,
      STUDIO_PUBLIC_PORT: '0',
      EGO_BIN: mock,
      PUFF_REFERENCE: path.resolve('studio/remote/sample.jpg'),
    },
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
  });
  const url = 'http://127.0.0.1:' + (await once(child.stdout, 'data'))[0].toString().trim().split(' ').at(-1);
  const call = async (body, status = 200) => {
    const res = await fetch(url + (body ? '/action' : '/data'), {
      method: body ? 'POST' : 'GET',
      headers: { origin, cookie: 'vm=test', 'content-type': 'application/json' },
      body: body && JSON.stringify({ id, ...body }),
    });
    const data = await res.json();
    assert.equal(res.status, status, data.error);
    return data;
  };
  const wait = async () => {
    for (let n = 0; n < 250; n++) {
      if (!read(db).tasks.some((t) => ['running', 'waiting'].includes(t.state))) return (await call()).items;
      await sleep(40);
    }
    assert.fail('mock timed out');
  };
  return { call, wait, home, dir, item, draft };
}
test('同名换绑拒绝陈旧确认，发布前可重试，发布结果不明不可重试，保留原账号主页和作品地址', async (t) => {
  const { call, wait } = await launch(t);
  const group = async () => (await call()).groups[0];
  const before = await group();
  const post = {
    id: 'clip-ok',
    op: 'publish',
    platform: 'yt',
    group: target.id,
    name: target.yt,
    kids: false,
    confirm: true,
    binding: before.bindings.yt.version,
  };
  await call({ ...target, op: 'group', profile: 'two', channel: chan('B') });
  await call(post, 400);
  post.binding = (await group()).bindings.yt.version;
  await call(post);
  let items = await wait();
  assert.equal(items[1].posts[0].retryable, true);
  await call(post);
  items = await wait();
  assert.equal(items[1].posts[1].state, 'unknown');
  await call(post, 400);
  await call({ ...post, platform: 'dy', name: target.dy, binding: (await group()).bindings.dy.version });
  await wait();
  await call({ ...target, op: 'group', dyHome: target.dyHome + 'b' });
  const record = (await call()).items[1].posts[2];
  assert.equal(record.home, target.dyHome);
  assert.equal(record.work, 'https://www.douyin.com/video/1234567890123456789');
  assert.equal((await call()).items[1].posts[1].home, 'https://www.youtube.com/channel/' + chan('B'));
});
test('临时编辑不改变已保存分镜，冲突和旧版本被拒绝；中断试图允许选择原设置', async (t) => {
  const { call, wait, item, draft } = await launch(t);
  const save = { op: 'autosave', changes: { ...plan, title: '' }, version: '', revision: item.plan.revision };
  const { version } = await call(save);
  await call(save, 400);
  const state = (await call()).items;
  assert.equal(state[0].plan.title, plan.title);
  assert.equal(state[0].workingCopy.changes.title, '');
  assert.equal(state[2].state, 'failed');
  await call({ op: 'inspect', revision: item.plan.revision, changes: plan });
  await call({ ...save, version }, 400);
  assert.equal((await call()).items[0].workingCopy, undefined);
  const make = {
    op: 'make',
    id: draft.id,
    revision: 'r',
    ticket: 'ticket',
    credits: draft.review.credits,
    confirm: true,
  };
  await call({ ...make, frameChoice: 'test' }, 400);
  await call({ ...make, frameChoice: 'original' });
  await wait();
});
test('中文完成后英文失败只补英文，英文已扣点只取回，两版原片均可复用', async (t) => {
  const { call, wait, item, home, dir } = await launch(t);
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=720x1280:r=2:d=8',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    path.join(home, 'mock.mp4'),
  ]);
  // Deliberate local composition failure after both downloads. No provider is used.
  fs.writeFileSync(path.join(dir, 'build.sh'), 'exit 1\n');
  await call({ op: 'inspect', revision: item.plan.revision, changes: plan });
  const edited = (await call()).items[0],
    revision = edited.plan.revision;
  const make = {
    op: 'make',
    ticket: edited.review.ticket,
    revision,
    credits: edited.review.credits,
    confirm: true,
  };
  assert.equal(make.credits, 48);
  await call({ ...make, credits: 24 }, 400);
  await call(make);
  await call(make, 400);
  const r = (await wait())[0].recovery;
  assert.deepEqual(r, { reuse: ['zh'], create: ['en'], fetch: [], blocked: [], credits: 24 });
  const resume = (info) => ({ op: 'resume', resume: info, revision, credits: info.credits, confirm: true });
  await call({ ...resume(r), credits: 0 }, 400);
  await call(resume(r));
  const partial = (await wait())[0].recovery;
  assert.deepEqual(partial.fetch, ['en']);
  assert.equal(partial.credits, 0);
  await call(resume(r), 400);
  await call(resume(partial));
  const done = (await wait())[0].recovery;
  assert.deepEqual(done.reuse, ['zh', 'en']);
  assert.equal(done.credits, 0);
  await call(resume(done));
  await wait();
  const calls = fs
    .readFileSync(path.join(home, 'calls'), 'utf8')
    .trim()
    .split('\n')
    .filter((x) => x !== 'quota');
  assert.deepEqual(calls, ['zh', 'en', 'en', 'restore']);
});
test('配音共用时间轴，预警提示动作与口型，拒绝非主页地址和错误回执', (t) => {
  assert.throws(
    () =>
      validate({ ...plan, mode: 'dub', shots: plan.shots.map((s, i) => ({ ...s, enDuration: i ? 2 : 6 })) }),
    /共用底片/,
  );
  const warnings = reviewStory({
    kind: 'puff',
    plan: validate(plan),
    params: normalized('puff'),
  }).warnings.join(' ');
  for (const key of ['嘴部', '运镜', '转场']) assert.ok(warnings.includes(key));
  assert.equal(douyinHome(target.dyHome + '?foo=bar'), target.dyHome);
  assert.throws(() => douyinHome('https://www.douyin.com/user/self'));
  assert.throws(() => douyinHome('https://example.org/user/MS4w123456789012'));
  assert.equal(workLink('yt', 'bad'), '');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-voice-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, 'voices'));
  fs.writeFileSync(path.join(home, 'voices', 'a'.repeat(24) + '.mp3'), 'mock');
  fs.writeFileSync(path.join(home, 'voices', 'unrelated.mp3'), 'unrelated');
  copyVoices(home, path.join(home, 'new'));
  assert.equal(fs.readdirSync(path.join(home, 'new', 'voices')).length, 1);
});
