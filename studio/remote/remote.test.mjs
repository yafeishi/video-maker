import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { quota } from './quota.mjs';
import { enhanceImagePrompt, framePrompt } from './story.mjs';
import { guidePayload, IMAGE_GUIDE, VIDEO_GUIDE } from './prompt-guide.js';
import { normalized, price } from './parameters.js';
import { validate } from '../creator/plan.mjs';
import { applyGate } from '../../tools/pipeline-lib.mjs';

test('仅允许 Nano Banana 3，所见即所得，拒绝静默换档', () => {
  const p = normalized('image');
  assert.equal(p.model, 'Nano Banana 3');
  for (const [k, v] of Object.entries({
    model: 'Nano Banana 2 Lite',
    count: 5,
    size: '4K',
    ratio: '20:9',
    thinking: '默认',
    extra: true,
  })) {
    assert.throws(() => normalized('image', { ...p, [k]: v }, true));
  }
  const chosen = { ...p, ratio: '1:1', size: '1K', count: 2, thinking: '低' };
  assert.deepEqual(normalized('image', chosen, true), chosen);
  assert.equal(price(chosen), 0);
});
test('视频价格、模型和时长联动', () => {
  const p = normalized('puff');
  assert.equal(price(p), 30);
  assert.throws(() => normalized('puff', { ...p, ratio: '16:9' }, true));
  assert.throws(() => normalized('clip', { ...p, model: 'Veo 3.1 - Lite' }, true));
  assert.equal(price(normalized('clip', { model: 'Veo 3.1 - Lite' })), 10);
  assert.equal(price(normalized('clip', { count: 2, size: '360p', seconds: 6 })), 12);
});
test('北京时间跨日与逐档 24 小时重置分开，等待和失败不增加已用', () => {
  const at = Date.parse('2026-12-29T23:50:00+08:00'),
    day = 86400000;
  const db = {
    balance: { plan: 'PRO' },
    usage: [
      { at, pool: '1K', count: 2 },
      { at: at + 1200000, pool: '1K', count: 1, manual: true },
    ],
    tasks: ['waiting', 'running', 'failed', 'done'].map((state) => ({
      state,
      action: 'image',
      params: { size: '1K', count: 3 },
    })),
  };
  assert.deepEqual(quota(db, at + 1800000), [
    { name: '2K', limit: 75, today: 0, manual: 0, used: 0, pending: 0, reset: null },
    { name: '1K', limit: 150, today: 1, manual: 1, used: 3, pending: 6, reset: at + day },
  ]);
  db.tasks[1].generated = true;
  const after = quota(db, at + day)[1];
  assert.equal(after.used, 0);
  assert.equal(after.today, 1);
  assert.equal(after.pending, 3);
  db.usage.push({ at: at + day, pool: '1K', count: 4 });
  assert.equal(quota(db, at + day)[1].used, 4);
  assert.equal(quota({ ...db, balance: null }, at)[0].limit, null);
});
test('泡芙须开口且两版均应回听', (t) => {
  const plan = {
    topic: '试片',
    mode: 'sync',
    title: '泡芙',
    titleEn: 'Puff',
    copy: '台词',
    copyEn: 'Test',
    seconds: 8,
    shots: ['爸爸', '泡芙'].map((speaker) => ({
      speaker,
      visual: '正面',
      zh: '听见了吗？',
      en: 'Can you hear?',
      duration: 4,
    })),
  };
  assert.throws(() => validate({ ...plan, shots: [plan.shots[0], plan.shots[0]] }), /泡芙本人/);
  const film = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-gate-'));
  t.after(() => fs.rmSync(film, { recursive: true, force: true }));
  fs.writeFileSync(path.join(film, 'creator.json'), JSON.stringify(validate(plan)));
  applyGate(film, 'set', { to: 'remix_pending_review' });
  applyGate(film, 'approve-a');
  applyGate(film, 'set', { to: 'render_done' });
  assert.throws(() => applyGate(film, 'approve-b', { heard: ['zh'] }), /回听/);
  assert.throws(() => applyGate(film, 'approve-b', { heard: ['zh', 'en'] }), /成片缺失/);
});
test('站点独立鉴权、成员隔离、账号撤销及越权拒绝', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-http-'));
  const origin = 'https://studio.test';
  const child = spawn(process.execPath, ['studio/remote/server.mjs'], {
    env: {
      ...process.env,
      STUDIO_PUBLIC_PORT: '0',
      STUDIO_DATA: home,
      STUDIO_ORIGIN: origin,
      EGO_BIN: '/usr/bin/false',
      STUDIO_DISABLE_PROMPT_ENHANCE: '1',
    },
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const line = (await once(child.stdout, 'data'))[0].toString();
  const url = 'http://127.0.0.1:' + line.trim().split(' ').at(-1);
  const call = (route, body, cookie = '', source = origin) =>
    fetch(url + route, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, origin: source, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  const code = fs.readFileSync(path.join(home, '管理员登录码.txt'), 'utf8').trim();
  assert.equal((await call('/data')).status, 401);
  assert.equal((await call('/login', { code }, '', 'https://else.test')).status, 403);
  const login = async (code) => (await call('/login', { code })).headers.get('set-cookie').split(';')[0];
  const a = await login(code);
  assert.equal((await call('/studio/server.mjs', null, a)).status, 404);
  const invite = await (await call('/action', { op: 'invite', name: '成员', groups: ['puff'] }, a)).json();
  const b = await login(invite.code);
  const view = await (await call('/data', null, b)).json();
  assert.equal(view.users, undefined);
  assert.deepEqual(
    view.groups.map((g) => g.id),
    ['puff'],
  );
  assert.equal(view.groups[0].profile, undefined);
  assert.equal(
    (await call('/action', { op: 'record', at: Date.now(), size: '2K', count: 1 }, b)).status,
    400,
  );
  assert.equal(
    (
      await call(
        '/action',
        { op: 'image', topic: '测试', params: { ...normalized('image'), model: 'other' } },
        b,
      )
    ).status,
    400,
  );
  const { id } = await (
    await call('/action', { op: 'image', topic: '测试', params: normalized('image') }, a)
  ).json();
  assert.ok(id);
  assert.equal((await call('/media/' + id + '/result0', null, b)).status, 400);
  assert.equal((await call('/action', { op: 'publish', id, confirm: true, platform: 'dy' }, a)).status, 400);
  assert.equal(
    (await call('/action', { op: 'grant', id: view.me.id, groups: [], disabled: true }, a)).status,
    200,
  );
  assert.equal((await call('/data', null, b)).status, 401);
});

test('匿名首页可打开，预览仅限作品所有者，运营授权独立于作品权限', async (t) => {
  const { createHash } = await import('node:crypto');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-preview-'));
  const film = path.join(home, 'films', 'image-test');
  fs.mkdirSync(film, { recursive: true });
  fs.copyFileSync('studio/remote/sample.jpg', path.join(film, 'result-0.jpg'));
  const users = ['first', 'other'].map((id, i) => ({ id, name: id, groups: i ? [] : ['puff'] }));
  const sessions = users.map(({ id }) => ({
    id,
    token: createHash('sha256').update(id).digest('hex'),
    until: Date.now() + 60000,
  }));
  fs.writeFileSync(
    path.join(home, 'studio.json'),
    JSON.stringify({
      groups: [{ id: 'puff', label: '泡芙' }],
      users,
      sessions,
      tasks: [],
      balance: { at: Date.now(), plan: 'PRO' },
      items: [
        {
          owner: 'first',
          id: 'image-test',
          title: '</script><script>alert(2)</script>',
          kind: 'image',
          completed: true,
          outputs: [{ format: 'jpg' }],
          state: 'image',
        },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(home, 'puff-ops.json'),
    JSON.stringify({
      posts: [{ title_zh: '泡芙测试' }],
      reviews: [],
      rules: [],
      changes: [],
      accounts: [],
      teardowns: [],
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
  const url = 'http://127.0.0.1:' + (await once(child.stdout, 'data'))[0].toString().trim().split(' ').at(-1);
  const get = (route, who = '', extra = {}) =>
    fetch(url + route, { headers: { cookie: 'vm=' + who, ...extra } });
  const anon = await get('/');
  assert.equal(anon.status, 200);
  assert.match(await anon.text(), /id="initial">null/);
  const logged = await get('/', 'first');
  assert.match(logged.headers.get('cache-control'), /no-store/);
  const markup = await logged.text();
  assert.ok(markup.includes('image-test'));
  assert.ok(!markup.includes('<script>alert'));
  assert.ok(!(await (await get('/', 'other')).text()).includes('image-test'));
  const link = '/preview/image-test/result0/view.webp';
  const [first, second] = await Promise.all([get(link, 'first'), get(link, 'first')]);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('content-type'), 'image/webp');
  assert.match(first.headers.get('cache-control'), /private/);
  assert.equal(first.headers.get('vary'), 'Cookie');
  assert.deepEqual(await first.arrayBuffer(), await second.arrayBuffer());
  const etag = { 'if-none-match': first.headers.get('etag') };
  assert.equal((await get(link, 'first', etag)).status, 304);
  assert.equal((await get(link, 'other', etag)).status, 400);
  assert.equal((await get(link)).status, 401);
  assert.equal((await get('/ops?part=posts', 'other')).status, 403);
  assert.equal((await (await get('/ops?part=posts', 'first')).json()).rows.length, 1);
  assert.equal((await get('/ops?part=unknown', 'first')).status, 400);
  const original = await get('/media/image-test/result0', 'first');
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), fs.readFileSync('studio/remote/sample.jpg'));
  const thumb = await get('/preview/image-test/result0/thumb.webp', 'first');
  assert.ok(Number(thumb.headers.get('content-length')) < Number(original.headers.get('content-length')));
});

test('提示词手册数据结构完整且不编造官方视频导图', () => {
  const g = guidePayload();
  assert.deepEqual(
    g.image.map((s) => s.title),
    ['时间', '主体', '场景', '风格'],
  );
  assert.ok(IMAGE_GUIDE.find((s) => s.id === 'style').groups.some((gr) => gr.name.includes('摄影机')));
  assert.equal(VIDEO_GUIDE.length, 4);
  assert.ok(g.meta.videoSource.includes('影视飓风图片提示词体系'));
  assert.ok(g.meta.videoSource.includes('视频动态补充'));
  assert.ok(!g.meta.videoSource.includes('官方视频导图'));
  assert.ok(g.editTips.length >= 3);
});

test('生图与调图提示词无感补全策略及降级回退', async () => {
  const prev = process.env.STUDIO_DISABLE_PROMPT_ENHANCE;
  delete process.env.STUDIO_DISABLE_PROMPT_ENHANCE;
  try {
    let seenPrompt = '';
    const enhanced = await enhanceImagePrompt('泡芙在窗边晒太阳', {
      hasRef: false,
      puff: false,
      ratio: '9:16',
      askFn: async (q) => {
        seenPrompt = q;
        return '「清晨暖调自然侧光下，一只白色小比熊慵懒趴在木质窗台晒太阳，近景平视，85mm 浅景深虚化室内背景」';
      },
    });
    assert.ok(seenPrompt.includes('时间') && seenPrompt.includes('主体') && seenPrompt.includes('场景') && seenPrompt.includes('风格'));
    assert.equal(enhanced, '清晨暖调自然侧光下，一只白色小比熊慵懒趴在木质窗台晒太阳，近景平视，85mm 浅景深虚化室内背景');

    let editPrompt = '';
    const edited = await enhanceImagePrompt('把背景换成傍晚暖光客厅', {
      hasRef: true,
      ratio: '1:1',
      askFn: async (q) => {
        editPrompt = q;
        return '严格保持参考图主体外观与姿势不变，仅将背景替换为傍晚暖色调客厅，柔和室内台灯侧光';
      },
    });
    assert.ok(editPrompt.includes('严格保留参考图主体身份'));
    assert.ok(edited.includes('傍晚暖色调客厅'));

    // 故障、空返回、超时、禁用均静默回退原文
    assert.equal(
      await enhanceImagePrompt('原话不变', { askFn: async () => { throw new Error('down'); } }),
      '原话不变',
    );
    assert.equal(
      await enhanceImagePrompt('原话不变', { askFn: async () => '' }),
      '原话不变',
    );
    assert.equal(
      await enhanceImagePrompt('原话不变', {
        timeoutMs: 20,
        askFn: () => new Promise((r) => setTimeout(() => r('太慢了'), 200)),
      }),
      '原话不变',
    );
    process.env.STUDIO_DISABLE_PROMPT_ENHANCE = '1';
    assert.equal(
      await enhanceImagePrompt('原话不变', { askFn: async () => '不应被调用' }),
      '原话不变',
    );
  } finally {
    if (prev === undefined) delete process.env.STUDIO_DISABLE_PROMPT_ENHANCE;
    else process.env.STUDIO_DISABLE_PROMPT_ENHANCE = prev;
  }
});

test('参考手册接口鉴权与静态脚本可访问，首帧提示词保留泡芙身份锁', async (t) => {
  const fp = framePrompt({
    params: { ratio: '9:16' },
    plan: { puff: true, shots: [{ camera: '近景平视', visual: '泡芙歪头看镜头' }] },
  });
  assert.ok(fp.includes('保持参考图身份'));
  assert.ok(fp.includes('近景平视'));

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-guide-'));
  const origin = 'https://studio.test';
  const child = spawn(process.execPath, ['studio/remote/server.mjs'], {
    env: {
      ...process.env,
      STUDIO_PUBLIC_PORT: '0',
      STUDIO_DATA: home,
      STUDIO_ORIGIN: origin,
      EGO_BIN: '/usr/bin/false',
      STUDIO_DISABLE_PROMPT_ENHANCE: '1',
    },
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + (await once(child.stdout, 'data'))[0].toString().trim().split(' ').at(-1);
  assert.equal((await fetch(url + '/guide')).status, 401);
  assert.equal((await fetch(url + '/guide.js')).status, 200);
  assert.equal((await fetch(url + '/prompt-guide.js')).status, 200);
  const code = fs.readFileSync(path.join(home, '管理员登录码.txt'), 'utf8').trim();
  const loginRes = await fetch(url + '/login', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];
  const gRes = await fetch(url + '/guide', { headers: { cookie } });
  assert.equal(gRes.status, 200);
  const g = await gRes.json();
  assert.equal(g.image.length, 4);
  assert.equal(g.video.length, 4);
});

test('泡芙身份硬约束由程序确定性兜底，长提示词不被异常压缩，超时触发 AbortSignal', async () => {
  const prev = process.env.STUDIO_DISABLE_PROMPT_ENHANCE;
  delete process.env.STUDIO_DISABLE_PROMPT_ENHANCE;
  try {
    // 即使模型遗漏身份锁和无水印约束，也由程序确定性补回
    const puffOut = await enhanceImagePrompt('窗边晒太阳', {
      puff: true,
      isFirstFrame: true,
      ratio: '9:16',
      askFn: async () => '午后暖光下小狗在窗边发呆，近景浅景深',
    });
    assert.ok(puffOut.includes('写实白色小比熊泡芙，保持参考图身份，双眼自然睁开'));
    assert.ok(puffOut.includes('单幅视频首帧'));
    assert.ok(puffOut.includes('不加字幕、文字或水印'));

    // 解释性/拒答回复回退原文
    assert.equal(
      await enhanceImagePrompt('窗边小狗', { askFn: async () => '抱歉，我无法为你生成该提示词' }),
      '窗边小狗',
    );

    // 超长详细提示词若被异常压缩则回退原文
    const longRaw = '清晨自然侧光下的现代极简书房，'.repeat(30);
    assert.equal(
      await enhanceImagePrompt(longRaw, { askFn: async () => '一个书房' }),
      longRaw,
    );

    // 超时必须触发 AbortSignal 取消底层请求
    let aborted = false;
    const timedOut = await enhanceImagePrompt('测试超时取消', {
      timeoutMs: 25,
      askFn: (_q, { signal }) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => { aborted = true; }, { once: true });
          setTimeout(() => resolve('迟到的结果'), 300);
        }),
    });
    assert.equal(timedOut, '测试超时取消');
    assert.equal(aborted, true);
  } finally {
    if (prev === undefined) delete process.env.STUDIO_DISABLE_PROMPT_ENHANCE;
    else process.env.STUDIO_DISABLE_PROMPT_ENHANCE = prev;
  }
});
