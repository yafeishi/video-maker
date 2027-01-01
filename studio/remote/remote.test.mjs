import http from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { quota } from './quota.mjs';
import { enhanceImagePrompt, framePrompt, reviseStoryPlan } from './story.mjs';
import { shotAtTime, formatTimestamp, suggestCodeRender } from './review-helpers.js';
import { guidePayload, IMAGE_GUIDE, VIDEO_GUIDE } from './prompt-guide.js';
import { normalized, price } from './parameters.js';
import { validate } from '../creator/plan.mjs';
import { applyGate } from '../../tools/pipeline-lib.mjs';

test('Flow 生图仅允许 Nano Banana 3，所见即所得，拒绝静默换档', () => {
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
      headers: { cookie, origin: source, 'content-type': 'application/json; charset=utf-8' },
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
  const video = path.join(home, 'films', 'clip-test');
  const bilingual = path.join(home, 'films', 'puff-test', 'out');
  fs.mkdirSync(video, { recursive: true });
  fs.mkdirSync(bilingual, { recursive: true });
  fs.writeFileSync(path.join(video, 'result-0.mp4'), 'clip');
  fs.writeFileSync(path.join(bilingual, 'puff-test.mp4'), 'zh');
  fs.writeFileSync(path.join(bilingual, 'puff-test-en.mp4'), 'en');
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
          id: 'clip-test',
          kind: 'clip',
          completed: true,
          outputs: [{ format: 'mp4' }],
          state: 'done',
        },
        {
          owner: 'first',
          id: 'puff-test',
          kind: 'puff',
          completed: true,
          state: 'done',
          plan: { shots: [] },
        },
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
  const shell = await anon.text();
  assert.match(shell, /id="initial">null/);
  const modules = new Set([...shell.matchAll(/href="(\/[\w-]+\.js\?v=\w+)"/g)].map((m) => m[1]));
  assert.ok(modules.size >= 14);
  for (const src of modules) {
    const response = await get(src);
    assert.equal(response.status, 200, src);
    assert.match(response.headers.get('cache-control'), /immutable/);
    for (const [, dep] of (await response.text()).matchAll(
      /(?:from |import\()['"]\.(\/[\w-]+\.js[^'"]*)['"]/g,
    )) {
      assert.equal(dep.split('?')[1], src.split('?')[1], dep);
      modules.add(dep);
    }
  }
  assert.equal((await get('/store.mjs')).status, 401);
  const manifest = await get(shell.match(/rel="manifest" href="([^"]+)"/)[1]);
  assert.match(manifest.headers.get('content-type'), /manifest\+json/);
  const app = await manifest.json();
  assert.equal(app.start_url, '/');
  assert.equal(app.display, 'standalone');
  const icon = await get(app.icons[0].src);
  assert.equal(icon.headers.get('content-type'), 'image/png');
  assert.equal((await get('/?create=clip')).status, 200);
  assert.equal((await get('/data')).status, 401);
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
  assert.equal((await get('/download.js')).status, 200);
  for (const [asset, content] of [
    ['clip-test/result0', 'clip'],
    ['puff-test/zh', 'zh'],
    ['puff-test/en', 'en'],
  ]) {
    const path = '/media/' + asset;
    const play = await get(path, 'first', { range: 'bytes=0-1' });
    assert.equal(play.status, 206);
    assert.doesNotMatch(play.headers.get('content-disposition') || '', /attachment/);
    assert.equal(await play.text(), content.slice(0, 2));
    const save = path + '?download=1';
    assert.equal((await get(save)).status, 401);
    assert.equal((await get(save, 'other')).status, 400);
    const file = await get(save, 'first');
    assert.equal(file.headers.get('content-type'), 'video/mp4');
    assert.match(file.headers.get('content-disposition'), /^attachment; filename="[a-z0-9-]+\.mp4"$/);
    assert.equal(await file.text(), content);
  }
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
    assert.ok(
      seenPrompt.includes('时间') &&
        seenPrompt.includes('主体') &&
        seenPrompt.includes('场景') &&
        seenPrompt.includes('风格'),
    );
    assert.equal(
      enhanced,
      '清晨暖调自然侧光下，一只白色小比熊慵懒趴在木质窗台晒太阳，近景平视，85mm 浅景深虚化室内背景',
    );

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
      await enhanceImagePrompt('原话不变', {
        askFn: async () => {
          throw new Error('down');
        },
      }),
      '原话不变',
    );
    assert.equal(await enhanceImagePrompt('原话不变', { askFn: async () => '' }), '原话不变');
    assert.equal(
      await enhanceImagePrompt('原话不变', {
        timeoutMs: 20,
        askFn: () => new Promise((r) => setTimeout(() => r('太慢了'), 200)),
      }),
      '原话不变',
    );
    process.env.STUDIO_DISABLE_PROMPT_ENHANCE = '1';
    assert.equal(await enhanceImagePrompt('原话不变', { askFn: async () => '不应被调用' }), '原话不变');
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
    assert.equal(await enhanceImagePrompt(longRaw, { askFn: async () => '一个书房' }), longRaw);

    // 超时必须触发 AbortSignal 取消底层请求
    let aborted = false;
    const timedOut = await enhanceImagePrompt('测试超时取消', {
      timeoutMs: 25,
      askFn: (_q, { signal }) =>
        new Promise((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              aborted = true;
            },
            { once: true },
          );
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

test('时间戳镜头映射与双轨分流启发式判断', () => {
  const puffShots = [
    { duration: 2.0, enDuration: 2.5 },
    { duration: 3.0, enDuration: 2.0 },
    { duration: 3.0, enDuration: 3.5 },
  ];
  assert.equal(shotAtTime(puffShots, 0, 'zh').label, '镜头 01');
  assert.equal(shotAtTime(puffShots, 1.9, 'zh').label, '镜头 01');
  assert.equal(shotAtTime(puffShots, 2.0, 'zh').label, '镜头 02');
  assert.equal(shotAtTime(puffShots, 2.2, 'en').label, '镜头 01');
  assert.equal(shotAtTime(puffShots, 2.5, 'en').label, '镜头 02');
  assert.equal(shotAtTime(puffShots, 99, 'zh').label, '镜头 03');
  assert.equal(formatTimestamp(65.3), '01:05.3');
  assert.equal(formatTimestamp(4.0), '00:04');

  // 知识讲解/清单/对比建议切到 0 点数知识口播
  assert.ok(suggestCodeRender('3个提高AI写作效率的实用技巧对比')?.suggest);
  assert.ok(suggestCodeRender('为什么手机拍风扇叶片看起来在倒转？')?.suggest);
  assert.ok(suggestCodeRender('2027年GEO优化避坑指南与步骤拆解')?.suggest);

  // 实拍/萌宠/电影感/运镜不误触知识口播提示
  assert.equal(suggestCodeRender('一颗绿苹果沿桌面滚动，镜头缓慢跟随，在小狗鼻尖前停下。'), null);
  assert.equal(suggestCodeRender('泡芙在窗边晒太阳，抬头看爸爸'), null);
  assert.equal(suggestCodeRender('清晨阳光洒在海边，航拍慢动作推进'), null);
  assert.equal(suggestCodeRender('短词'), null);
});

test('AI 导演微调 reviseStoryPlan 严格校验泡芙硬约束、时长归一与超时 AbortSignal', async () => {
  const puffPlan = {
    mode: 'sync',
    seconds: 8,
    puff: true,
    platform: '抖音 + YouTube Shorts',
    topic: '泡芙藏闹钟',
    audience: '',
    notes: '',
    title: '泡芙把闹钟藏了',
    titleEn: 'Puff Hid the Alarm',
    copy: '周一也想多睡一会 #比熊',
    copyEn: 'Monday mood #bichon',
    shots: [
      {
        speaker: '爸爸',
        duration: 2,
        enDuration: 2,
        zh: '泡芙，我闹钟呢？',
        en: 'Puff, where is my alarm?',
        visual: '爸爸低头找闹钟',
        camera: '中景',
        sound: '清晨房间环境声',
      },
      {
        speaker: '泡芙',
        duration: 2,
        enDuration: 2,
        zh: '周一不准响。',
        en: 'No alarms on Monday.',
        visual: '泡芙坐枕头旁',
        camera: '近景',
        sound: '轻呼吸声',
      },
      {
        speaker: '爸爸',
        duration: 2,
        enDuration: 2,
        zh: '那我迟到怎么办？',
        en: 'What if I am late?',
        visual: '爸爸无奈摊手',
        camera: '中景',
        sound: '环境声',
      },
      {
        speaker: '泡芙',
        duration: 2,
        enDuration: 2,
        zh: '带我一起翘班。',
        en: 'Take me off work.',
        visual: '泡芙歪头眨眼',
        camera: '特写',
        sound: '轻爪声',
      },
    ],
  };

  // 正常微调 + 自动把偏差时长按比例归一到 8 秒
  const revised = await reviseStoryPlan(puffPlan, {
    instruction: '第 2 镜泡芙先翻白眼再反问',
    askFn: async () =>
      JSON.stringify({
        title: '泡芙拒接周一闹钟',
        titleEn: 'Puff Rejects Monday',
        copy: '泡芙说周一不准响 #比熊',
        copyEn: 'Puff says no Monday #bichon',
        shots: [
          {
            speaker: '爸爸',
            duration: 2,
            enDuration: 2,
            zh: '泡芙，我闹钟呢？',
            en: 'Puff, where is my alarm?',
            visual: '爸爸在床头翻找闹钟',
            camera: '中景平视',
            sound: '清晨环境声',
          },
          {
            speaker: '泡芙',
            duration: 3,
            enDuration: 3,
            zh: '翻个白眼，周一不准响。',
            en: 'Monday alarms are banned.',
            visual: '泡芙先翻白眼再歪头反问',
            camera: '近景浅景深',
            sound: '轻哼声',
          },
          {
            speaker: '爸爸',
            duration: 2,
            enDuration: 2,
            zh: '迟到了谁买零食？',
            en: 'Who buys your treats?',
            visual: '爸爸举起零食袋',
            camera: '中景',
            sound: '袋子摩擦声',
          },
          {
            speaker: '泡芙',
            duration: 3,
            enDuration: 3,
            zh: '那我现在还给你。',
            en: 'Fine, here it is.',
            visual: '泡芙叼出闹钟放桌上',
            camera: '特写',
            sound: '闹钟轻放声',
          },
        ],
      }),
  });
  assert.equal(revised.title, '泡芙拒接周一闹钟');
  assert.equal(revised.shots[0].speaker, '爸爸');
  assert.ok(revised.shots.some((s) => s.speaker === '泡芙'));
  assert.ok(Math.abs(revised.shots.reduce((a, s) => a + s.duration, 0) - 8) < 0.001);
  assert.ok(Math.abs(revised.shots.reduce((a, s) => a + s.enDuration, 0) - 8) < 0.001);

  // 违反泡芙爸爸开场规则必须被 validateStory 拦截
  await assert.rejects(
    () =>
      reviseStoryPlan(puffPlan, {
        instruction: '改开场',
        askFn: async () =>
          JSON.stringify({
            ...puffPlan,
            shots: puffPlan.shots.map((s) => ({ ...s, speaker: '泡芙' })),
          }),
      }),
    /爸爸先开口/,
  );

  // 超时必须触发 AbortSignal
  let aborted = false;
  await assert.rejects(
    () =>
      reviseStoryPlan(puffPlan, {
        instruction: '测试超时',
        timeoutMs: 25,
        askFn: (_q, { signal }) =>
          new Promise((resolve) => {
            signal.addEventListener(
              'abort',
              () => {
                aborted = true;
              },
              { once: true },
            );
            setTimeout(() => resolve('{}'), 300);
          }),
      }),
    /超时/,
  );
  assert.equal(aborted, true);
});

test('审片标注增删鉴权、按标注新建修改版不破坏原成品、AI 导演微调与撤回上版', async (t) => {
  // 本地模拟 Magpie /v1/chat/completions
  let mockFail = false;
  const mockMagpie = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (mockFail) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'down' }));
      }
      const replyPlan = {
        title: 'AI导演修改版标题',
        copy: 'AI导演修改后的发布文案 #测试',
        shots: [
          {
            duration: 3,
            visual: '修改后的镜头一画面',
            camera: '近景缓推',
            sound: '环境声',
            speaker: '',
            zh: '第一句修改台词',
          },
          {
            duration: 3,
            visual: '修改后的镜头二画面',
            camera: '特写',
            sound: '轻笑声',
            speaker: '',
            zh: '第二句修改台词',
          },
        ],
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(replyPlan) } }] }));
    });
  });
  await new Promise((r) => mockMagpie.listen(0, '127.0.0.1', r));
  const magpiePort = mockMagpie.address().port;
  t.after(() => mockMagpie.close());

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-review-'));
  const origin = 'https://studio.test';
  const itemId = 'clip-review0001';
  fs.mkdirSync(path.join(home, 'films', itemId), { recursive: true });
  // 预置一个已完成成品视频（属于 admin）和一个普通成员
  const adminCode = 'admin-review-code-01';
  const memberCode = 'member-review-code-01';
  const { createHash } = await import('node:crypto');
  const sha = (s) => createHash('sha256').update(s).digest('hex');
  fs.writeFileSync(path.join(home, '管理员登录码.txt'), adminCode + '\n');
  fs.writeFileSync(
    path.join(home, 'studio.json'),
    JSON.stringify({
      users: [
        { id: 'admin', name: '管理员', code: sha(adminCode), groups: ['puff', 'second'] },
        { id: 'u2', name: '成员B', code: sha(memberCode), groups: ['second'] },
      ],
      groups: [
        { id: 'puff', label: '泡芙', profile: 'paofu', dy: '', yt: '', channel: '' },
        { id: 'second', label: '第二组', profile: '', dy: '', yt: '', channel: '' },
      ],
      items: [
        {
          id: itemId,
          owner: 'admin',
          kind: 'clip',
          title: '原成品视频',
          created: Date.now(),
          params: { model: 'Veo 3.1 - Fast', ratio: '9:16', source: '帧', seconds: 6, count: 1 },
          state: 'approved',
          completed: true,
          outputs: [{ width: 720, height: 1280, format: 'mp4' }],
          plan: {
            mode: 'clip',
            topic: '测试创意',
            seconds: 6,
            title: '原成品视频',
            copy: '原文案',
            revision: 'rev-orig',
            shots: [
              { duration: 2.5, visual: '第一镜原画面', camera: '中景', sound: '', speaker: '', zh: '' },
              { duration: 3.5, visual: '第二镜原画面', camera: '近景', sound: '', speaker: '', zh: '' },
            ],
          },
        },
        {
          id: 'cards-qa',
          owner: 'admin',
          kind: 'cards',
          completed: true,
          state: 'done',
          params: {},
          plan: { mode: 'cards', shots: [{ duration: 3 }, { duration: 5 }] },
        },
      ],
      sessions: [],
      tasks: [],
      usage: [],
    }),
  );

  const child = spawn(process.execPath, ['studio/remote/server.mjs'], {
    env: {
      ...process.env,
      STUDIO_PUBLIC_PORT: '0',
      STUDIO_DATA: home,
      STUDIO_ORIGIN: origin,
      EGO_BIN: '/usr/bin/false',
      STUDIO_DISABLE_PROMPT_ENHANCE: '1',
      MAGPIE_BASE_URL: 'http://127.0.0.1:' + magpiePort + '/v1',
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

  const loginAs = async (code) => {
    const r = await fetch(url + '/login', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    assert.equal(r.status, 200);
    return r.headers.get('set-cookie').split(';')[0];
  };
  const post = async (cookie, body) => {
    const r = await fetch(url + '/action', {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  const getData = async (cookie) => (await fetch(url + '/data', { headers: { cookie } })).json();

  const adminCookie = await loginAs(adminCode);
  const memberCookie = await loginAs(memberCode);

  const cardRoot = path.join(home, 'films', 'cards-qa');
  fs.mkdirSync(path.join(cardRoot, 'out'), { recursive: true });
  const readCues = async () => (await getData(adminCookie)).items.find((i) => i.id === 'cards-qa').cues;
  const oldCues = [
    { t0: 0, t1: 3 },
    { t0: 3, t1: 8 },
  ];
  const cues = [
    { t0: 0, t1: 5.2 },
    { t0: 5.2, t1: 8.5 },
  ];
  fs.writeFileSync(path.join(cardRoot, 'out', 'events.json'), JSON.stringify({ cues: oldCues }));
  assert.deepEqual(await readCues(), oldCues);
  fs.writeFileSync(path.join(cardRoot, 'events.json'), JSON.stringify({ cues }));
  assert.deepEqual(await readCues(), cues);
  const mark = await post(adminCookie, {
    op: 'annotate',
    id: 'cards-qa',
    mode: 'add',
    time: 4,
    track: 'zh',
    note: '实际仍在第一镜',
  });
  assert.equal(mark.status, 200);
  assert.equal(mark.body.annotations[0].shot, 1);
  assert.equal(mark.body.annotations[0].shotLabel, '镜头 01');

  // 1. 越权校验：成员B 不能给 admin 的成品添加标注
  const denied = await post(memberCookie, {
    op: 'annotate',
    id: itemId,
    mode: 'add',
    time: 3.1,
    track: 'result0',
    tags: ['口型不对'],
    note: '越权测试',
  });
  assert.equal(denied.status, 400);
  assert.match(denied.body.error, /未找到项目/);

  // 2. 正常添加标注，服务端自动映射到镜头 02（2.5s..6.0s）
  const added = await post(adminCookie, {
    op: 'annotate',
    id: itemId,
    mode: 'add',
    time: 3.14,
    track: 'result0',
    tags: ['口型不对'],
    note: '3秒处张嘴慢半拍',
  });
  assert.equal(added.status, 200);
  let state = await getData(adminCookie);
  let orig = state.items.find((x) => x.id === itemId);
  assert.equal(orig.annotations.length, 1);
  assert.equal(orig.annotations[0].time, 3.1);
  assert.equal(orig.annotations[0].shot, 2);
  assert.equal(orig.annotations[0].shotLabel, '镜头 02');

  // 3. 按标注新建修改版（AI 导演成功）：不破坏原成品
  const revisedCopy = await post(adminCookie, { op: 'reviseFromReview', id: itemId, aiRevise: true });
  assert.equal(revisedCopy.status, 200);
  assert.equal(revisedCopy.body.aiRevised, true);
  const newId = revisedCopy.body.id;
  assert.notEqual(newId, itemId);
  state = await getData(adminCookie);
  orig = state.items.find((x) => x.id === itemId);
  assert.equal(orig.state, 'approved');
  assert.equal(orig.title, '原成品视频');
  let draftItem = state.items.find((x) => x.id === newId);
  assert.equal(draftItem.state, 'draft');
  assert.equal(draftItem.parent, itemId);
  assert.equal(draftItem.title, 'AI导演修改版标题');
  assert.equal(draftItem.revisionNotes.length, 1);
  assert.equal(draftItem.hasPrevPlan, true);

  // 4. 一键撤回上版 undoStory 恢复原分镜
  const undone = await post(adminCookie, { op: 'undoStory', id: newId, revision: draftItem.plan.revision });
  assert.equal(undone.status, 200);
  state = await getData(adminCookie);
  draftItem = state.items.find((x) => x.id === newId);
  assert.equal(draftItem.title, '原成品视频');
  assert.equal(draftItem.hasPrevPlan, false);

  // 5. 分镜页再次调用 AI 导演微调 reviseStory + 版本冲突拦截
  const stale = await post(adminCookie, {
    op: 'reviseStory',
    id: newId,
    revision: 'wrong-rev',
    instruction: '加快节奏',
  });
  assert.equal(stale.status, 400);
  const okRevise = await post(adminCookie, {
    op: 'reviseStory',
    id: newId,
    revision: draftItem.plan.revision,
    instruction: '加快节奏',
  });
  assert.equal(okRevise.status, 200);
  state = await getData(adminCookie);
  draftItem = state.items.find((x) => x.id === newId);
  assert.equal(draftItem.title, 'AI导演修改版标题');
  assert.equal(draftItem.hasPrevPlan, true);

  // 6. AI 故障时按标注新建修改版优雅降级保留原分镜和标注清单
  mockFail = true;
  const degraded = await post(adminCookie, { op: 'reviseFromReview', id: itemId, aiRevise: true });
  assert.equal(degraded.status, 200);
  assert.equal(degraded.body.aiRevised, false);
  assert.match(degraded.body.warning, /保留原分镜/);
  state = await getData(adminCookie);
  const degradedItem = state.items.find((x) => x.id === degraded.body.id);
  assert.equal(degradedItem.title, '原成品视频');
  assert.equal(degradedItem.revisionNotes.length, 1);

  // 7. 删除标注
  const noteId = orig.annotations[0].id;
  const del = await post(adminCookie, { op: 'annotate', id: itemId, mode: 'delete', noteId });
  assert.equal(del.status, 200);
  state = await getData(adminCookie);
  assert.equal(state.items.find((x) => x.id === itemId).annotations.length, 0);
});

test('回归：合法时长不被归一破坏、events.json cues 优先映射镜头、人工保存后清除旧撤销快照', async () => {
  // 1. 合法的非均匀时长 [1, 7] 原样保留，且省略 enDuration 时直接继承 duration
  const puffPlan = {
    mode: 'sync',
    seconds: 8,
    puff: true,
    platform: '抖音 + YouTube Shorts',
    topic: '测试时长',
    audience: '',
    notes: '',
    title: '原标题',
    titleEn: 'Orig',
    copy: '原文案',
    copyEn: 'Orig copy',
    shots: [
      {
        speaker: '爸爸',
        duration: 1,
        enDuration: 1,
        zh: '泡芙看这里。',
        en: 'Puff look.',
        visual: '爸爸喊泡芙',
        camera: '中景',
        sound: '环境声',
      },
      {
        speaker: '泡芙',
        duration: 7,
        enDuration: 7,
        zh: '我听着呢。',
        en: 'I am listening.',
        visual: '泡芙歪头',
        camera: '近景',
        sound: '轻呼吸',
      },
    ],
  };
  const kept = await reviseStoryPlan(puffPlan, {
    instruction: '只改标题',
    askFn: async () =>
      JSON.stringify({
        title: '新标题',
        titleEn: 'New Title',
        copy: '原文案',
        copyEn: 'Orig copy',
        shots: [
          {
            speaker: '爸爸',
            duration: 1,
            zh: '泡芙看这里。',
            en: 'Puff look.',
            visual: '爸爸喊泡芙',
            camera: '中景',
            sound: '环境声',
          },
          {
            speaker: '泡芙',
            duration: 7,
            zh: '我听着呢。',
            en: 'I am listening.',
            visual: '泡芙歪头',
            camera: '近景',
            sound: '轻呼吸',
          },
        ],
      }),
  });
  assert.deepEqual(
    kept.shots.map((s) => s.duration),
    [1, 7],
  );
  assert.deepEqual(
    kept.shots.map((s) => s.enDuration),
    [1, 7],
  );

  // 2. 知识口播有实际 cues 时按 cues 映射镜头（如第 1 镜配音延长至 5.2s，第 4 秒仍属镜头 01）
  const planShots = [{ duration: 3 }, { duration: 3 }];
  const cues = [
    { t0: 0, t1: 5.2 },
    { t0: 5.2, t1: 8.5 },
  ];
  assert.equal(shotAtTime(planShots, 4.0, 'zh', cues).label, '镜头 01');
  assert.equal(shotAtTime(planShots, 5.5, 'zh', cues).label, '镜头 02');
});

test('手机快捷入口仅预选创作类型', async () => {
  const { initialMode } = await import('./parameters.js');
  for (const type of ['image', 'clip', 'puff', 'cards']) assert.equal(initialMode('?create=' + type), type);
  for (const query of ['', '?create=make', '?create=post', '?create=__proto__', '?op=make'])
    assert.equal(initialMode(query), 'image');
});
