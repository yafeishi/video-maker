import { gzipSync } from 'node:zlib';
import { douyinHome, homepage, workLink } from './accounts.mjs';
import sharp from 'sharp';
import { preview, tiny } from './previews.mjs';
import {draftClip,validateStory,reviewStory,framePrompt,prompt,enhanceImagePrompt,reviseStoryPlan} from './story.mjs';
import {shotAtTime} from './review-helpers.js';
import { guidePayload } from './prompt-guide.js';
import { grokStatus, checkGrokApproval } from './grok.mjs';
import { normalized, price, pool, isGrok } from './parameters.js';
import { quota } from './quota.mjs';
import { verify } from './output.mjs';
// Public origin. No repository static mount, shell endpoint, browser control or provider credentials in the client.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sendFile } from '../../core/render/serve.mjs';
import { read, write, draft, savePlan } from '../creator/plan.mjs';
import { applyGate } from '../../tools/pipeline-lib.mjs';
import { ego } from './ego.mjs';
import { checkPin, isPin } from './pin.mjs';
import { continuation, languages, rawPath, checksum, copyVoices } from './recovery.mjs';

process.umask(0o077);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HOME = process.env.STUDIO_DATA || path.join(os.homedir(), 'services/video-maker');
const origin = process.env.STUDIO_ORIGIN || 'https://studio.danghb.cn';
const run = promisify(execFile);
const key = () => randomBytes(24).toString('base64url');
const digest = (s) => createHash('sha256').update(s).digest('hex');
const dbFile = path.join(HOME, 'studio.json');
const files = path.join(HOME, 'films');
fs.mkdirSync(files, { recursive: true, mode: 0o700 });
const adminFile = path.join(HOME, '管理员登录码.txt');
const groups = [
  { id: 'puff', label: '泡芙', profile: 'paofu', dy: '', yt: '', channel: '' },
  { id: 'second', label: '第二组', profile: '', dy: '', yt: '', channel: '' },
];
if (!fs.existsSync(dbFile)) {
  const code = key();
  fs.writeFileSync(adminFile, code + '\n', { mode: 0o600, flag: 'wx' });
  write(dbFile, {
    users: [{ id: 'admin', name: '管理员', code: digest(code), groups: ['puff', 'second'] }],
    groups,
    items: [],
    sessions: [],
    tasks: [],
  });
}
const db = read(dbFile);
const grokFile=path.join(HOME,'grok-binding.json');
const grokAccount=fs.existsSync(grokFile)?read(grokFile):null;
const grokEnabled=!!(grokAccount?.profile && /^[a-f0-9]{64}$/.test(grokAccount?.identity));
const pinSecret = db.users.some(u => u.pin) ? fs.readFileSync(path.join(HOME, 'studio-pin.key')) : null;
db.usage ??= [];
const persist = () => write(dbFile, db);
const safeUser = (u) => ({ id: u.id, name: u.name, groups: u.groups, disabled: u.disabled || false });
const dir = (item) => path.join(files, item.id);
const fail = (message) => {
  throw new Error('UI ' + message);
};
function requireIt(value, message = '此操作暂时不可用') {
  if (!value) fail(message);
}
function text(value, max = 200) {
  requireIt(typeof value === 'string' && value.trim().length <= max, '请检查字数');
  return value.trim();
}
const allowed = (user, item) => user.id === 'admin' || item.owner === user.id;
const find = (user, id) => {
  const item = db.items.find((row) => row.id === id);
  requireIt(item && allowed(user, item), '未找到项目');
  return item;
};
function account(user, id, platform) {
  const g = db.groups.find((x) => x.id === id);
  requireIt(
    user &&
      !user.disabled &&
      g &&
      user.groups.includes(id) &&
      ['dy', 'yt'].includes(platform) &&
      g.profile &&
      g[platform] &&
      homepage(g,platform),
    '请先由管理员分配并绑定账号',
  );
  return { profile: g.profile, name: g[platform], channel: g.channel, home: homepage(g,platform) };
}
// The version travels with the rendered option, never with a later poll's group data.
function binding(g, platform) {
  return digest(JSON.stringify([g.id, g.version, g.profile, platform, g[platform], homepage(g,platform)]));
}
function destination(dest, platform) {
  return digest(JSON.stringify([platform, platform === 'yt' ? dest.channel : (dest.home || dest.dyHome || dest.profile)]));
}
const stages = {
  draft: '分镜待确认',
  image: '图片已就绪',
  done: '待审片',
  approved: '可发布',
  failed: '需要处理',
};
function actualCues(item) {
  if (!item?.completed || item.kind !== 'cards') return undefined;
  try {
    const file = path.join(dir(item), 'out', 'events.json');
    if (!fs.existsSync(file)) return undefined;
    const ev = read(file);
    if (Array.isArray(ev?.cues) && ev.cues.length) {
      return ev.cues.map(({ t0, t1 }) => ({ t0, t1 }));
    }
  } catch {}
  return undefined;
}
function syncTestFrame(item) {
  delete item.edits;
  if (!item.testId) return;
  const t = db.items.find((x) => x.id === item.testId);
  if (!t || t.title !== framePrompt(item)) delete item.testId;
  else if (t.parentRevision) t.parentRevision = item.plan.revision;
}
function summary(item, user, recent) {
  const { id, title, owner, state, kind, created, plan, error, hasFrame, completed } = item;
  const jobs = db.tasks.filter((t) => t.item === id);
  const pending = jobs.find((t) => ['waiting', 'running'].includes(t.state));
  const recoverable =
    !completed && ['image', 'clip'].includes(kind) && item.restore?.ids.length === item.params.count;
  const status =
    pending?.step ||
    (recoverable ? '等待取回' : jobs.some((t) => t.state === 'unknown') ? '待核查' : stages[state] || state);
  const posts = jobs
    .filter((t) => t.action === 'post')
    .map((t) => ({
      platform: t.platform,
      account: t.account.name,
      destination: destination(t.account,t.platform),
      home:t.account.home || (t.platform==='yt'?homepage(t.account,'yt'):''),
      work:workLink(t.platform,t.receipt),
      retryable: t.state === 'failed',
      state: t.state,
      receipt: t.receipt || '',
      step: t.step,
    }));
  return {
    archived: !!item.archived,
    character:item.character,
    review:item.review,
    workingCopy:item.state==='draft'&&!item.review?item.edits?.[user.id]:undefined,
    testId:item.testId,
    parent:item.parent,
    usedTest:item.usedTest,
    annotations:item.annotations||[],
    revisionNotes:item.revisionNotes,
    cues:actualCues(item),
    hasPrevPlan:!!(item.prevPlan?.shots && (!item.prevPlanFor || item.prevPlanFor === item.plan?.revision)),
    recoverable,
    recovery: pending ? undefined : continuation(item,dir(item)),
    uncertain: jobs.some(t=>t.state==='unknown'),
    params: item.params,
    outputs: item.outputs,
    quick:
      recent && kind === 'image' && completed
        ? item.outputs.map((_, i) => tiny(outFile(item, i)))
        : undefined,
    receipts: item.receipts,
    pick: item.pick,
    id,
    title,
    flowPrompt: item.flowPrompt,
    owner,
    state,
    kind,
    created,
    plan,
    hasFrame,
    completed,
    status,
    pending: !!pending,
    posts,
    ...(error ? { error: user.id === 'admin' ? error : item.feedback || '需要管理员核对，请稍后回来查看。' } : {}),
  };
}
function view(user) {
  const admin = user.id === 'admin';
  return {
    quota: quota(db),
    grok:grokEnabled?grokStatus(db):null,
    balance: db.balance,
    balanceDirty: db.balanceDirty,
    me: safeUser(user),
    items: db.items.filter((i) => allowed(user, i)).map((i, index) => summary(i, user, index < 4)),
    groups: db.groups
      .filter((g) => user.groups.includes(g.id))
      .map((g) => ({
        ...(admin ? g : { id: g.id, label: g.label, dy: g.dy, yt: g.yt }),
        bindings: Object.fromEntries(['dy','yt'].map(k=>[k,{
          version: binding(g,k), destination: destination(g,k), home:homepage(g,k),
        }])),
      })),
    ...(admin
      ? {
          users: db.users.map(safeUser),
          tasks: db.tasks
            .slice(-15)
            .reverse()
            .map(({ action, state, step, actor, platform }) => ({ action, state, step, actor, platform })),
        }
      : {}),
  };
}
function queue(item, user, action, options = {}) {
  requireIt(
    !db.tasks.some((t) => t.item === item.id && ['running', 'waiting'].includes(t.state)),
    '任务已在进行中',
  );
  const task = {
    actor: user.id,
    item: item.id,
    action,
    id: key().slice(0, 12),
    state: 'waiting',
    step: '等待制作',
    ...options,
  };
  db.tasks.push(task);
  delete item.error;
  delete item.feedback;
  persist();
  setImmediate(next);
}
const ref =
  process.env.PUFF_REFERENCE || path.join(ROOT, '../交接/bichon-puff-character/v5.2/泡芙V5.2-坐姿顺毛.png');
const mediaRun = (cmd, args, opts = {}) =>
  run(cmd, args, { timeout: 480000, cwd: ROOT, env: { ...process.env, WORKBENCH_ROOT: ROOT }, ...opts });
const outFile = (item, i = 0) => path.join(dir(item), 'result-' + i + '.' + item.outputs[i].format);
const selectedFile = (item, english = false) =>
  item.kind === 'clip'
    ? outFile(item, item.pick)
    : path.join(dir(item), 'out', item.id + (english ? '-en' : '') + '.mp4');
async function generate(item, job, step, lang) {
  const { params } = item,
    image = item.kind === 'image';
  const grok=isGrok(params);
  if (grok) {
    requireIt(grokEnabled, 'Grok 暂未绑定');
    if (image) {
      requireIt(item.confirmed?.grokRuns === 1 && item.confirmed.count === params.count &&
        item.confirmed.ratio === params.ratio, '请先确认 Grok 生图参数');
    } else {
      requireIt(item.confirmed?.grokRuns && item.confirmed.revision === item.plan.revision, '请先核对 Grok 视频用量');
    }
  }
  const tmp = fs.mkdtempSync(path.join(dir(item), 'transfer-'));
  try {
    const temp = path.join(tmp, 'incoming');
    const chosen=item.usedTest&&db.items.find(x=>x.id===item.usedTest&&x.parent===item.id&&x.completed);
    if(item.usedTest)requireIt(chosen,'所选首帧已不可用');
    const input = chosen?outFile(chosen):item.hasFrame
      ? path.join(dir(item), item.id + '.jpg')
      : item.character || lang
        ? ref
        : undefined;
    const part=lang ? (item.parts ??= {})[lang] ??= {} : null;
    const restore=lang ? part.restore : job.action==='restore' ? item.restore : undefined;
    if (input && !restore) requireIt(fs.existsSync(input), '缺少参考图');
    const id = job.id + (lang ? '-' + lang : '');
    if (part && !restore) {
      requireIt(!part.uncertain && !part.hash && (!job.resume || job.resume.create.includes(lang)), '未确认重新生成，已停止');
      part.uncertain=true;
      persist();
    }
    const result = await ego(
      {
        restore,
        type: image ? (grok ? 'grokImage' : 'image') : (grok ? 'grokVideo' : 'video'),
        profile: grok ? grokAccount.profile : 'paofu',
        ...(grok?{identity:grokAccount.identity,approved:!restore}:{}),
        input,
        params,
        id,
        limit: price(params),
        output: temp,
        prompt:item.plan?.shots?prompt(item.plan,lang||'zh',item.params):item.flowPrompt||item.title,
      },
      step,
      ({ generated, actual, cost, ids, project }) => {
        if (ids?.length === params.count && project) {
          (part || item).restore = { project, ids, actual, cost };
          if (part) part.uncertain=false;
        }
        job.generated = true;
        item.receipts ??= [];
        item.receipts.push({ lang, generated, actual, cost, at:Date.now() });
        if (image && !grok && !db.usage.some((e) => e.id === id))
          db.usage.push({ id, pool: pool(params), count: generated, at: Date.now() });
        else if (grok) db.grokDirty=true;
        else if (!image) db.balanceDirty = true;
        persist();
      },
    ).catch(e=>{
      if(grok && !restore)db.grokDirty=true;
      if(part && !restore && e.uncertain===false) part.uncertain=false;
      throw e;
    });
    requireIt(
      Object.entries(params).every(([k, v]) => result.actual?.[k] === v),
      '设置回执不符',
    );
    const seen = new Set(),
      checked = [];
    for (let i = 0; i < params.count; i++) {
      const source = temp + (i ? '.' + i : '');
      const info = await verify(source, params);
      const hash = digest(fs.readFileSync(source));
      requireIt(!seen.has(hash), '下载结果重复，请核查原图');
      seen.add(hash);
      if (!image) await mediaRun('ffmpeg', ['-v', 'error', '-xerror', '-i', source, '-f', 'null', '-']);
      checked.push({ info, source });
    }
    if (!lang) item.outputs = [];
    for (const [i, { info, source }] of checked.entries()) {
      item.outputs ??= [];
      item.outputs.push(info);
      fs.renameSync(source, lang ? path.join(dir(item), 'raw', lang + '.mp4') : outFile(item, i));
    }
    if (lang) {
      part.hash=checksum(rawPath(dir(item),lang));
      part.uncertain=false;
      persist();
    }
    if (!lang) {
      item.completed = true;
      item.state = image ? 'image' : 'done';
      delete item.restore;
      if (job.action === 'restore') {
        for (const prior of db.tasks.filter((t) => t.item === item.id && t.state === 'unknown')) {
          prior.state = 'done';
          prior.step = '已从原项目取回';
        }
      }
    }
  } finally {
    // Only delete our scratch directory when results are safely saved or can be downloaded again.
    if (
      item.completed ||
      item.restore || item.parts?.[lang]?.restore ||
      (lang && fs.existsSync(path.join(dir(item), 'raw', lang + '.mp4'))) ||
      !fs.readdirSync(tmp).length
    )
      fs.rmSync(tmp, { recursive: true, force: true });
  }
}
async function produce(item, task, step) {
  const film = dir(item),
    plan = item.plan;
  await mediaRun(process.execPath, [path.join(ROOT, 'tools/check-hook.mjs'), film]);
  if (plan.mode==='dub') {
    step('先校验两版配音时长，复用已缓存的声音');
    try {
      await mediaRun(path.join(ROOT,'.venv/bin/python'), [path.join(ROOT,'studio/creator/render.py'),film,'--check-voices']);
    } catch(e) {
      const match=e.stderr?.match(/VOICE_TOO_LONG (zh|en) (\d+)/);
      if(match)fail('第 '+match[2]+' 镜'+(match[1]==='zh'?'中文':'英文')+'配音超时，请复制分镜缩短台词。');
      fail('配音预检失败，请管理员核对配音服务后续作。');
    }
  }
  if (plan.puff) {
    const langs=languages(plan);
    // Check all retained files before spending anything on a missing language.
    for(const lang of langs) {
      const part=item.parts?.[lang];
      if(part?.hash && fs.existsSync(rawPath(film,lang)))
        requireIt(checksum(rawPath(film,lang))===part.hash, '已存原片发生变化，请管理员核对');
    }
    for (const lang of [...langs].sort((a,b)=>Number(!!item.parts?.[b]?.restore)-Number(!!item.parts?.[a]?.restore))) {
      const name = lang === 'zh' ? '中文' : '英文';
      const part=item.parts?.[lang];
      if(part?.hash && fs.existsSync(rawPath(film,lang))) {
        step('沿用'+name+'原片');
        continue;
      }
      if(part?.restore)step('只取回'+name+'原片');
      await generate(item, task, (s) => step(name + ' · ' + s), lang);
    }
  }
  step('合成字幕、声音和封面');
  await mediaRun(process.execPath, [path.join(ROOT, 'tools/build-if-approved.mjs'), film]);
  item.completed = true;
  item.state = 'done';
}
async function post(item, t, step, user) {
  const dest = account(user, t.group, t.platform);
  const group=db.groups.find(g=>g.id===t.group);
  requireIt(t.binding === binding(group,t.platform) && JSON.stringify(dest) === JSON.stringify(t.account), '账号已调整，未上传');
  requireIt(item.state === 'approved', '成片未确认');
  const english = t.platform === 'yt' && item.plan.puff;
  const input = selectedFile(item, english);
  requireIt(digest(fs.readFileSync(input)) === t.hash, '成片已变化');
  step('核对发布账号');
  const result = await ego(
    {
      id: t.id,
      type: t.platform,
      profile: dest.profile,
      account: dest,
      input,
      kids: t.kids,
      title: english ? item.plan.titleEn : item.plan.title,
      copy: english ? item.plan.copyEn : item.plan.copy,
    },
    step,
  );
  t.receipt = workLink(t.platform,result.receipt) ? result.receipt : '';
  if (!t.receipt) {
    t.state = 'unknown';
    step('已提交，待核实作品编号');
  }
}
let busy = false,
  lastSync = 0;
async function syncBalance() {
  requireIt(!busy, '后台正在制作，稍后会自动更新');
  busy = true;
  lastSync = Date.now();
  try {
    const { plan, credits, reset } = await ego({ type: 'quota', id: key().slice(0, 12), profile: 'paofu' });
    db.balance = { at: Date.now(), plan, credits, reset };
    db.balanceDirty = false;
  } catch {
    db.balanceDirty = true;
    fail('暂时无法同步余额');
  } finally {
    persist();
    busy = false;
    setImmediate(next);
  }
}
let lastGrok=0;
async function syncGrok(){
  requireIt(grokEnabled,'Grok 暂未绑定');
  requireIt(!busy && !db.tasks.some(t=>t.state==='waiting'),'正在制作，稍后再刷新');
  requireIt(Date.now()-lastGrok>60000,'刚刚同步过，请稍后刷新');
  lastGrok=Date.now();
  busy=true;
  try{
    const {usage}=await ego({type:'grokUsage',id:key().slice(0,12),profile:grokAccount.profile,identity:grokAccount.identity});
    requireIt(Number.isFinite(usage?.percent),'未读到 Grok 订阅用量');
    db.grokUsage={plan:usage.plan,percent:usage.percent,reset:usage.reset,included:usage.included,at:Date.now()};
    db.grokDirty=false;
  }catch{
    db.grokDirty=true;
    fail('无法核对 Grok 订阅，请管理员检查登录状态');
  }finally{persist();busy=false;setImmediate(next)}
}
function refresh() {
  if (
    !busy &&
    !db.tasks.some((t) => t.state === 'waiting') &&
    (db.balanceDirty || Date.now() - (db.balance?.at || 0) > 1800000) &&
    Date.now() - lastSync > 120000
  )
    syncBalance().catch(() => {});
}

for (const t of db.tasks.filter((t) => t.state === 'running')) {
  t.state = 'unknown';
  t.step = '上次任务中断，请管理员核查';
  const item = db.items.find((i) => i.id === t.item);
  if (item) {
    item.error = t.step;
    if (!item.completed && t.action !== 'post') {
      item.state='failed';
      // Older tasks had no per-language checkpoint. Do not infer that no charge occurred.
      if(item.kind==='puff' && !item.parts)
        item.parts=Object.fromEntries(languages(item.plan).map(lang=>[lang,{uncertain:true}]));
    }
  }
  persist();
}
async function next() {
  if (busy) return;
  const t = db.tasks.find((x) => x.state === 'waiting');
  if (!t) return;
  busy = true;
  const item = db.items.find((i) => i.id === t.item),
    user = db.users.find((u) => u.id === t.actor);
  const step = (s) => {
    t.step = s;
    persist();
  };
  try {
    requireIt(user && !user.disabled && allowed(user, item), '权限已撤销');
    t.state = 'running';
    step('正在准备');
    if (['clip', 'image', 'restore'].includes(t.action)) await generate(item, t, step);
    else if (t.action === 'build') await produce(item, t, step);
    else await post(item, t, step, user);
    if (item.completed) void warm(item);
    if (t.action==='build' && item.completed) {
      for (const prior of db.tasks.filter(x=>x.item===item.id && x.state==='unknown' && x.action==='build')) {
        prior.state='done';
        prior.step='已续作完成';
      }
    }
    if (t.state === 'running') {
      t.state = 'done';
      step(t.action === 'post' ? '平台已返回回执' : '制作完成');
    }
  } catch (e) {
    // Never return provider logs, signed URLs, browser text, or local file paths to the public client.
    const msg = e.message.startsWith('UI ')
      ? e.message.slice(3)
      : e.code || e.stderr
        ? '合成失败，请检查素材、字幕长度及开场'
        : '后台提示 ' + e.message.slice(0, 100);
    item.error = msg;
    item.feedback = /^第 \d+ 镜(中文|英文)配音超时/.test(msg) ? msg : undefined;
    t.step = msg;
    t.state = e.uncertain || msg.includes('已提交') ? 'unknown' : 'failed';
    if(t.action==='post') t.step=t.state==='unknown'?'提交结果不确定，请管理员核实，勿重复发布':'未点击发布，可排查后重试';
    if (t.action !== 'post') item.state = 'failed';
  } finally {
    persist();
    busy = false;
    setImmediate(next);
  }
}
function adminChange(user, b) {
  requireIt(user.id === 'admin', '仅管理员可操作');
  if (b.op === 'record') {
    requireIt(
      ['1K', '2K'].includes(b.size) && Number.isInteger(b.count) && b.count > 0 && b.count <= 600,
      '请检查分辨率与张数',
    );
    requireIt(
      Number.isInteger(b.at) && b.at <= Date.now() && b.at > Date.now() - 86400000,
      '请填写最近 24 小时内实际出图时间',
    );
    requireIt(
      !db.usage.some((e) => e.manual && e.at === b.at && e.pool === b.size),
      '该分钟已补录，请勿重复',
    );
    db.usage.push({ id: key().slice(0, 12), pool: b.size, count: b.count, at: b.at, manual: true });
    persist();
    return {};
  }
  if (b.op === 'group') {
    const g = db.groups.find((g) => g.id === b.id);
    requireIt(g);
    const patch = {};
    for (const k of ['label', 'dy', 'yt', 'profile', 'channel']) patch[k] = text(b[k], 80);
    requireIt(
      patch.label && (!patch.channel || /^UC[\w-]{22}$/.test(patch.channel)),
      '频道 ID 需为 UC 开头的 24 位字符',
    );
    requireIt(
      ((!patch.dy && !patch.yt) || patch.profile) && Boolean(patch.yt) === Boolean(patch.channel),
      '请完整填写浏览器资料和频道信息',
    );
    requireIt(!db.tasks.some(t=>t.group===g.id && t.action==='post' && t.state==='running'), '账号正在发布，请完成后再修改绑定');
    patch.dyHome=douyinHome(text(b.dyHome||'',500));
    requireIt(Boolean(patch.dyHome)===Boolean(patch.dy),'请同时填写抖音昵称及完整主页链接');
    Object.assign(g, patch, {version:key()});
    persist();
    return {};
  }
  const ids = db.groups.filter((g) => b.groups?.includes(g.id)).map((g) => g.id);
  const u = db.users.find((u) => u.id === b.id);
  if (b.op === 'grant') {
    requireIt(u && u.id !== 'admin');
    u.groups = ids;
    u.disabled = b.disabled === true;
    if (u.disabled) db.sessions = db.sessions.filter((s) => s.id !== u.id);
    persist();
    return {};
  }
  const name = text(b.name, 30);
  requireIt(name && !db.users.some((u) => u.name === name), '请使用未占用的成员名');
  const code = key();
  db.users.push({ id: key().slice(0, 12), name, code: digest(code), groups: ids });
  persist();
  return { code };
}
async function inheritAssets(item,copy) {
  const film=dir(item), id=copy.id;
  if(item.plan.mode==='dub')copyVoices(film,dir(copy));
  const chosenTest =
      item.usedTest && db.items.find((x) => x.id === item.usedTest && x.parent === item.id && x.completed);
  if (chosenTest && fs.existsSync(outFile(chosenTest))) {
    await mediaRun('ffmpeg', ['-v','error','-i',outFile(chosenTest),'-frames:v','1','-q:v','2',path.join(dir(copy), id + '.jpg')]);
    copy.hasFrame=true;
  } else if (item.hasFrame) {
    fs.copyFileSync(path.join(film,item.id+'.jpg'), path.join(dir(copy),id+'.jpg'));
    copy.hasFrame=true;
  }
}
const activeDraft = new Set();
async function action(user, b) {
  if (['invite', 'group', 'grant', 'record'].includes(b.op)) return adminChange(user, b);
  if(b.op==='refreshGrok'){await syncGrok();return {}}
  if (b.op === 'refresh') {
    requireIt(Date.now() - lastSync > 60000, '刚刚同步过，请稍后刷新');
    await syncBalance();
    return {};
  }
  if(b.op==='clip')fail('请刷新页面，确认分镜后再生成视频');
  if (['image', 'draft'].includes(b.op)) {
    requireIt(!activeDraft.has(user.id), '正在生成分镜');
    requireIt(
      db.tasks.filter((t) => t.actor === user.id && ['running', 'waiting'].includes(t.state)).length < 3,
      '请等待前面的任务完成',
    );
    const kind=b.op==='draft'?b.mode:'image';
    requireIt(b.op==='image'||['cards','puff','clip'].includes(kind),'请选择创作类型');
    const topic = text(b.topic, ['puff','cards'].includes(kind) ? 200 : 3000);
    requireIt(topic, '请填写创意');
    const params = normalized(kind, b.params, true);
    if(isGrok(params)) requireIt(grokEnabled,'Grok 暂未绑定，请联系管理员');
    if (kind === 'image') checkGrokApproval(grokEnabled, params, 1, b);
    requireIt(!(b.upload && b.frame), '只能选择一张参考图');
    function checkLimit() {
      if (kind !== 'image' || isGrok(params)) return;
      const q = quota(db).find((q) => q.name === pool(params));
      requireIt(!q.limit || q.used + q.pending + params.count <= q.limit, '本轮额度不足，请切换分辨率');
    }
    checkLimit();
    const frame = b.frame ? find(user, b.frame) : null;
    const index = b.index ?? 0;
    if (frame)
      requireIt(
        frame.kind === 'image' && frame.completed && Number.isInteger(index) && frame.outputs[index],
        '请选择已完成的图片',
      );
    const base = { owner: user.id, created: Date.now(), kind, params };
    const addFrame = async (item) => {
      if (b.upload) {
        requireIt(
          !frame &&
            !b.character &&
            kind !== 'cards' &&
            typeof b.upload === 'string' &&
            b.upload.length <= 5500000,
          '图片过大或选了多个参考图',
        );
        const file = path.join(dir(item), item.id + '.jpg');
        const bytes = Buffer.from(b.upload, 'base64');
        requireIt(bytes[0] === 255 && bytes[1] === 216, '参考图格式有误');
        fs.writeFileSync(file, bytes);
        try {
          await mediaRun(
            path.join(ROOT, '.venv/bin/python'),
            [
              '-c',
              'from PIL import Image; import sys; im=Image.open(sys.argv[1],formats=["JPEG"]); assert max(im.size)<=4096; im.convert("RGB").save(sys.argv[1],quality=96)',
              file,
            ],
            { timeout: 15000 },
          );
        } catch {
          fs.rmSync(file, { force: true });
          fail('图片解码失败，请换一张图片');
        }
        item.hasFrame = true;
      } else if (frame) {
        await mediaRun('ffmpeg', [
          '-v',
          'error',
          '-i',
          outFile(frame, index),
          '-frames:v',
          '1',
          '-q:v',
          '2',
          path.join(dir(item), item.id + '.jpg'),
        ]);
        item.hasFrame = true;
      }
      requireIt(!user.disabled, '权限已撤销');
    };
    activeDraft.add(user.id);
    try {
      if (kind === 'image' || kind === 'clip') {
        const clipNotes=kind==='clip'?text(b.notes||'',1500):'';
        const script=kind==='clip'?await draftClip(topic,params,clipNotes):null;
        const item = {
          ...base,
          id: kind + '-' + randomBytes(8).toString('hex'),
          title: script?.title||topic,
          plan: script?{...script,revision:key()}:undefined,
          character: !frame && b.character === true,
          state: script?'draft':'making',
        };
        fs.mkdirSync(dir(item));
        try {
          await addFrame(item);
          if (kind === 'image') {
            if (isGrok(params)) {
              item.confirmed = { by: user.id, at: Date.now(), grokRuns: b.grokRuns, count: params.count, ratio: params.ratio };
            }
            item.flowPrompt = await enhanceImagePrompt(topic, {
              hasRef: !!item.hasFrame,
              puff: !!(item.character || frame?.character),
              ratio: params.ratio,
            });
            if (frame?.character) item.character = true;
          }
          checkLimit();
        } catch (e) {
          fs.rmSync(dir(item), { recursive: true, force: true });
          throw e;
        }
        db.items.unshift(item);
        if(script)persist();else queue(item, user, kind, { params });
        return { id: item.id };
      }
      const mode = kind === 'cards' ? 'cards' : b.voice === 'dub' ? 'dub' : 'sync';
      const plan = await draft({
        mode,
        topic,
        seconds: params.seconds || 30,
        platform: '抖音',
        notes: text(b.notes || '', 1500),
      });
      const id = path.basename(savePlanWithRoot(plan));
      const item = {
        ...base,
        id,
        title: plan.title,
        state: 'draft',
        plan: read(path.join(files, id, 'creator.json')),
      };
      try {
        await addFrame(item);
      } catch (e) {
        fs.rmSync(dir(item), { recursive: true, force: true });
        throw e;
      }
      db.items.unshift(item);
      persist();
      return { id };
    } finally {
      activeDraft.delete(user.id);
    }
  }
  const item = find(user, b.id),
    film = dir(item);
  requireIt(
    !db.tasks.some((t) => t.item === item.id && ['running', 'waiting'].includes(t.state)),
    '任务仍在进行',
  );
  if (b.op === 'archive') {
    requireIt(item.completed || item.state === 'draft' || item.state === 'failed');
    item.archived = b.archived === true;
    persist();
    return {};
  }
  if (b.op === 'resume') {
    const resume=continuation(item,film);
    requireIt(resume && !resume.blocked.length && b.confirm===true && b.revision===item.plan.revision &&
      b.credits===resume.credits && JSON.stringify(b.resume)===JSON.stringify(resume),
      '续作内容已变，请刷新后核对');
    requireIt(read(path.join(film,'creator.json')).revision===item.confirmed.revision,'已批准分镜发生变化');
    checkGrokApproval(grokEnabled,item.params,resume.grokRuns,b);
    requireIt(!resume.credits || !db.balance || db.balanceDirty || db.balance.credits>=resume.credits,'当前点数不足');
    item.state='making';
    queue(item,user,'build',{params:item.params,resume});
    return {id:item.id};
  }
  if (b.op === 'restore') {
    requireIt(
      !item.completed &&
        ['image', 'clip'].includes(item.kind) &&
        item.restore?.ids.length === item.params.count,
      '未找到可取回的原文件',
    );
    queue(item, user, 'restore');
    return { id: item.id };
  }
  if (b.op === 'revise') {
    requireIt(item.plan?.shots);
    const clip=item.kind==='clip';
    const id = clip?'clip-'+randomBytes(8).toString('hex'):path.basename(savePlanWithRoot(item.plan));
    if(clip)fs.mkdirSync(path.join(files,id));
    const copy = {
      id,
      kind: item.kind,
      owner: user.id,
      title: item.title,
      created: Date.now(),
      params: item.params,character:item.character,
      state: 'draft',
      plan: clip?{...item.plan,revision:key()}:read(path.join(files, id, 'creator.json')),
    };
    await inheritAssets(item,copy);
    db.items.unshift(copy);
    persist();
    return { id };
  }
  if (b.op === 'annotate') {
    requireIt(item.completed && item.kind !== 'image', '仅已完成视频支持审片标注');
    const opMode = b.mode === 'delete' ? 'delete' : 'add';
    item.annotations ??= [];
    if (opMode === 'delete') {
      const noteId = text(b.noteId || '', 40);
      requireIt(noteId, '缺少标注编号');
      item.annotations = item.annotations.filter((a) => a.id !== noteId);
      persist();
      return { id: item.id, annotations: item.annotations };
    }
    requireIt(item.annotations.length < 50, '单个作品最多保留 50 条标注');
    const rawTime = Number(b.time);
    requireIt(Number.isFinite(rawTime) && rawTime >= 0 && rawTime <= 3600, '时间点无效');
    const t = Math.round(rawTime * 10) / 10;
    const allowedTracks = item.kind === 'clip'
      ? (item.outputs || []).map((_, k) => 'result' + k)
      : item.plan?.puff
        ? ['zh', 'en']
        : ['zh'];
    const track = typeof b.track === 'string' && allowedTracks.includes(b.track) ? b.track : allowedTracks[0] || 'zh';
    const lang = track === 'en' ? 'en' : 'zh';
    const rawTags = Array.isArray(b.tags) ? b.tags : [];
    const tags = [...new Set(rawTags.slice(0, 5).map((x) => text(String(x || ''), 20)).filter(Boolean))];
    const note = text(b.note || '', 200);
    requireIt(tags.length > 0 || note, '请选择问题标签或填写说明');
    const matched = shotAtTime(item.plan?.shots, t, lang, actualCues(item));
    item.annotations.push({
      id: key().slice(0, 10),
      time: t,
      track,
      lang,
      shot: matched?.number || null,
      shotLabel: matched?.label || '',
      tags,
      note,
      at: Date.now(),
      by: user.name,
    });
    item.annotations.sort((a, c) => a.time - c.time || a.at - c.at);
    persist();
    return { id: item.id, annotations: item.annotations };
  }
  if (b.op === 'reviseFromReview') {
    requireIt(item.plan?.shots && item.completed && item.kind !== 'image', '当前作品暂不支持按标注新建修改版');
    const notes = Array.isArray(item.annotations) ? item.annotations.map((a) => ({ ...a })) : [];
    const basePlan = structuredClone(item.plan);
    const wantAi = b.aiRevise === true && notes.length > 0;
    let revisedPlan = null;
    let warning = '';
    if (wantAi) {
      requireIt(!activeDraft.has(user.id), '正在处理分镜，请稍候');
      activeDraft.add(user.id);
      try {
        revisedPlan = await reviseStoryPlan(basePlan, { instruction: '', annotations: notes });
      } catch {
        warning = 'AI 导演暂不可用，已保留原分镜和标注清单';
      } finally {
        activeDraft.delete(user.id);
      }
      requireIt(!user.disabled, '权限已撤销');
    }
    const finalPlan = revisedPlan || basePlan;
    const clip = item.kind === 'clip';
    const id = clip ? 'clip-' + randomBytes(8).toString('hex') : path.basename(savePlanWithRoot(finalPlan));
    if (clip) fs.mkdirSync(path.join(files, id));
    const copy = {
      id,
      kind: item.kind,
      owner: user.id,
      parent: item.id,
      title: finalPlan.title || item.title,
      created: Date.now(),
      params: item.params,
      character: item.character,
      state: 'draft',
      revisionNotes: notes,
      plan: clip ? { ...finalPlan, revision: key() } : read(path.join(files, id, 'creator.json')),
    };
    if (revisedPlan) {
      copy.prevPlan = basePlan;
      copy.prevPlanFor = copy.plan.revision;
    }
    await inheritAssets(item,copy);
    db.items.unshift(copy);
    persist();
    return { id, aiRevised: !!revisedPlan, ...(warning ? { warning } : {}) };
  }
  if(['saveStory','inspect','editStory','testFrame','make','reviseStory','undoStory'].includes(b.op)){
    requireIt(item.state==='draft'&&item.plan?.shots&&b.revision===item.plan.revision,'分镜已更新，请刷新后重试');
  }
  if(b.op==='autosave'){
    requireIt(item.state==='draft'&&!item.review&&item.plan?.shots&&b.revision===item.plan.revision,'分镜已更新，暂存未同步');
    requireIt((item.edits?.[user.id]?.version||'')===b.version,'其他页面有新草稿，请核对后手动保存');
    const c=b.changes;
    requireIt(c && JSON.stringify(c).length<=22000 && Array.isArray(c.shots) && c.shots.length>=2 && c.shots.length<=16,'草稿过长');
    // Allow incomplete fields, but keep the validated plan and approval ticket entirely separate.
    const strings=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,text(obj[k]??'',1500)]));
    const fields=strings(c,['title','copy','titleEn','copyEn']);
    fields.shots=c.shots.map(s=>({
      ...strings(s,['camera','visual','sound','speaker','zh','en']),
      duration:Number.isFinite(s.duration)?s.duration:0,
      enDuration:Number.isFinite(s.enDuration)?s.enDuration:0,
    }));
    item.edits??={};
    const version=key();
    item.edits[user.id]={version,changes:fields};
    persist();return {version};
  }
  if(b.op==='saveStory'||b.op==='inspect'){
    const { title, titleEn, copy, copyEn, shots } = b.changes;
    const plan = validateStory({ ...item.plan, title, titleEn, copy, copyEn, shots });
    if(item.kind==='clip')item.plan={...plan,revision:key()};
    else{
      savePlan(ROOT,film,{...plan,revision:item.plan.revision});
      item.plan=read(path.join(film,'creator.json'));
    }
    delete item.prevPlan;
    delete item.prevPlanFor;
    syncTestFrame(item);
    item.title=plan.title;
    item.review=b.op==='inspect'?{...reviewStory(item),ticket:key()}:undefined;
    if(item.review && item.kind!=='cards' && (item.hasFrame || item.character || item.plan.puff)){
      const current=item.review;
      const source=item.hasFrame?path.join(film,item.id+'.jpg'):ref;
      const {width,height}=await sharp(source).metadata().catch(()=>({}));
      const [w,h]=item.params.ratio.split(':').map(Number);
      if(!width || !height)current.warnings.push('无法读取参考图，请换图或联系管理员核对。');
      else if(Math.abs(width*h/(height*w)-1)>.05)current.warnings.push('原参考图 '+width+' × '+height+' 与视频 '+item.params.ratio+' 画幅不同。请检查裁切，建议先试一张同画幅首帧。');
    }
    persist();return {id:item.id};
  }
  if(b.op==='editStory'){
    delete item.review;persist();return {id:item.id};
  }
  if(b.op==='reviseStory'){
    requireIt(!activeDraft.has(user.id),'正在处理分镜，请稍候');
    const instruction=text(b.instruction||'',500);
    const useNotes=b.useNotes===true&&Array.isArray(item.revisionNotes)&&item.revisionNotes.length>0;
    requireIt(instruction||useNotes,'请填写修改意见');
    const expectedRevision=item.plan.revision;
    const snapshot=b.changes
      ? validateStory({...item.plan,title:b.changes.title,titleEn:b.changes.titleEn,copy:b.changes.copy,copyEn:b.changes.copyEn,shots:b.changes.shots})
      : structuredClone(item.plan);
    activeDraft.add(user.id);
    try{
      const revised=await reviseStoryPlan(snapshot,{instruction,annotations:useNotes?item.revisionNotes:[]});
      requireIt(!user.disabled,'权限已撤销');
      requireIt(item.state==='draft'&&item.plan?.revision===expectedRevision,'分镜已更新，请刷新后重试');
      requireIt(!db.tasks.some((t)=>t.item===item.id&&['running','waiting'].includes(t.state)),'任务仍在进行');
      item.prevPlan=snapshot;
      if(item.kind==='clip')item.plan={...revised,revision:key()};
      else{
        savePlan(ROOT,film,{...revised,revision:item.plan.revision});
        item.plan=read(path.join(film,'creator.json'));
      }
      item.prevPlanFor=item.plan.revision;
      syncTestFrame(item);
      item.title=revised.title;
      delete item.review;
      persist();
      return {id:item.id};
    }finally{
      activeDraft.delete(user.id);
    }
  }
  if(b.op==='undoStory'){
    requireIt(item.prevPlan?.shots&&(!item.prevPlanFor||item.prevPlanFor===item.plan.revision),'没有可撤回的上一版分镜');
    const restored=validateStory(item.prevPlan);
    if(item.kind==='clip')item.plan={...restored,revision:key()};
    else{
      savePlan(ROOT,film,{...restored,revision:item.plan.revision});
      item.plan=read(path.join(film,'creator.json'));
    }
    delete item.prevPlan;
    delete item.prevPlanFor;
    syncTestFrame(item);
    item.title=restored.title;
    delete item.review;
    persist();
    return {id:item.id};
  }
  if(b.op==='testFrame'){
    requireIt(!activeDraft.has(user.id),'正在处理分镜或首帧');
    requireIt(db.tasks.filter((t)=>t.actor===user.id&&['running','waiting'].includes(t.state)).length<3,'请等待前面的任务完成');
    requireIt(item.review&&item.kind!=='cards'&&b.ticket===item.review.ticket&&b.confirm===true,'请先核对分镜');
    const old=db.items.find(x=>x.id===item.testId);
    requireIt(!old||old.state==='failed'&&!old.restore&&!db.tasks.some(t=>t.item===old.id&&t.state==='unknown'),'首帧已提交，请勿重复操作');
    const params=normalized('image',{ratio:item.params.ratio,size:'1K',count:1,thinking:'高'});
    const q=quota(db).find(q=>q.name==='1K');
    requireIt(!q.limit||q.used+q.pending<q.limit,'1K 生图额度不足');
    const expectedRevision=item.plan.revision;
    const expectedTicket=item.review.ticket;
    const rawFramePrompt=framePrompt(item);
    activeDraft.add(user.id);
    try{
      const flowPrompt=await enhanceImagePrompt(rawFramePrompt,{hasRef:!!item.hasFrame,puff:!!(item.plan.puff||item.character),isFirstFrame:true,ratio:params.ratio});
      requireIt(!user.disabled,'权限已撤销');
      requireIt(item.state==='draft'&&item.plan?.revision===expectedRevision&&item.review?.ticket===expectedTicket,'分镜已更新，请刷新后重试');
      requireIt(!db.tasks.some((t)=>t.item===item.id&&['running','waiting'].includes(t.state)),'任务仍在进行');
      const latest=db.items.find(x=>x.id===item.testId);
      requireIt(!latest||latest.state==='failed'&&!latest.restore,'首帧已提交，请勿重复操作');
      const q2=quota(db).find(q=>q.name==='1K');
      requireIt(!q2.limit||q2.used+q2.pending<q2.limit,'1K 生图额度不足');
      const test={id:'image-'+randomBytes(8).toString('hex'),owner:item.owner,kind:'image',created:Date.now(),
        title:rawFramePrompt,flowPrompt,parent:item.id,parentRevision:expectedRevision,params,character:!!(item.plan.puff||item.character),hasFrame:item.hasFrame,state:'making'};
      fs.mkdirSync(dir(test));
      if(item.hasFrame)fs.copyFileSync(path.join(film,item.id+'.jpg'),path.join(dir(test),test.id+'.jpg'));
      db.items.unshift(test);item.testId=test.id;
      queue(test,user,'image',{params});return {id:item.id};
    }finally{
      activeDraft.delete(user.id);
    }
  }
  if(b.op==='make'){
    const checked=reviewStory(item);
    checkGrokApproval(grokEnabled,item.params,checked.grokRuns,b);
    requireIt(item.review&&b.confirm===true&&item.review.ticket===b.ticket&&b.credits===checked.credits&&
      !b.changes&&JSON.stringify(checked.prompts)===JSON.stringify(item.review.prompts),'请重新核对脚本和点数');
    const test=db.items.find(x=>x.id===item.testId);
    if(test){
      requireIt(['image','failed'].includes(test.state),'首帧还在生成，请稍候');
      requireIt(b.frameChoice==='original'||(b.frameChoice==='test'&&test.completed&&(!test.parentRevision||test.parentRevision===item.plan.revision)),'请选择与当前分镜匹配的首帧');
    }
    if(checked.credits){
      requireIt(!db.balance||db.balanceDirty||db.balance.credits>=checked.credits,'当前点数不足');
    }
    if(item.kind!=='cards' && !(test&&b.frameChoice==='test') && (item.hasFrame||item.character||item.plan.puff))
      requireIt(fs.existsSync(item.hasFrame?path.join(film,item.id+'.jpg'):ref),'无法读取参考图，请重新选图');
    if(item.kind!=='clip'){
      applyGate(film,'set',{to:'remix_pending_review'});
      applyGate(film,'approve-a',{by:user.name,note:'网页确认脚本和制作预览'});
    }
    if(test&&b.frameChoice==='test')item.usedTest=test.id;
    item.state='making';
    if(item.kind==='puff')item.parts={};
    item.confirmed={by:user.id,at:Date.now(),credits:checked.credits,grokRuns:checked.grokRuns,revision:item.plan.revision};
    delete item.review;
    queue(item,user,item.kind==='clip'?'clip':'build',{params:item.params});
  } else if (b.op === 'approve') {
    requireIt(item.state === 'done' && b.confirm === true);
    if (item.kind === 'clip') {
      requireIt(
        Number.isInteger(b.pick) && item.outputs[b.pick] && b.heard?.includes('zh'),
        '请选择并确认审片',
      );
      item.pick = b.pick;
      item.plan = { ...item.plan,title: text(b.title, 30), copy: text(b.copy, 700) };
      requireIt(item.plan.title && item.plan.copy, '请填写标题和文案');
    } else {
      applyGate(film, 'approve-b', { by: user.name, heard: b.heard, note: '网页确认回听' });
    }
    item.state = 'approved';
    persist();
  } else if (b.op === 'publish') {
    requireIt(item.state === 'approved' && b.confirm === true, '请先确认成片');
    requireIt(b.platform !== 'yt' || typeof b.kids === 'boolean', '请选择儿童受众设置');
    const target = account(user, b.group, b.platform);
    const group=db.groups.find(g=>g.id===b.group);
    requireIt(target.name === b.name && binding(group,b.platform)===b.binding, '账号已更改，请刷新后重新确认');
    requireIt(
      !db.tasks.some(
        (t) =>
          t.item === item.id &&
          t.action === 'post' &&
          t.platform === b.platform &&
          t.state !== 'failed' &&
          (destination(t.account,t.platform) === destination(target,b.platform) ||
            (b.platform==='dy'&&!t.account.home&&t.account.profile===target.profile)),
      ),
      '该账号已有提交记录，请勿重复发布',
    );
    const english = b.platform === 'yt' && item.plan.puff;
    const file = selectedFile(item, english);
    queue(item, user, 'post', {
      kids: b.kids,
      platform: b.platform,
      group: b.group,
      account: target,
      binding: b.binding,
      hash: digest(fs.readFileSync(file)),
    });
  } else fail('未知操作');
  return { id: item.id };
}
function savePlanWithRoot(plan) {
  return savePlan(ROOT, null, plan, files);
}
const attempts = new Map();
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
const publicAssets = new Map();
for (const name of ['front.js', 'download.js', 'editor-tools.js', 'ops.js', 'guide.js', 'prompt-guide.js', 'review-helpers.js', 'front.css', 'parameters.js', 'ui.css', 'sample.jpg', 'studio.webmanifest', 'studio-icon.png']) {
  const file = path.join(ROOT, name === 'ui.css' ? 'studio/creator' : 'studio/remote', name);
  const body = fs.readFileSync(file);
  const contentType = { js: 'text/javascript', css: 'text/css', jpg: 'image/jpeg', png: 'image/png', webmanifest: 'application/manifest+json' }[name.split('.').pop()];
  publicAssets.set('/' + name, { body, contentType, etag: '"' + digest(body) + '"' });
}
const version = digest(Buffer.concat([...publicAssets.values()].map((a) => a.body))).slice(0, 16);
const versioned = (s) =>
  s.replace(/(front\.js|download\.js|editor-tools\.js|ops\.js|guide\.js|prompt-guide\.js|review-helpers\.js|parameters\.js|ui\.css|front\.css|sample\.jpg|studio\.webmanifest|studio-icon\.png)(?=['"])/g, '$1?v=' + version);
for (const assetName of ['/front.js', '/guide.js','/editor-tools.js']) {
  const asset = publicAssets.get(assetName);
  asset.body = Buffer.from(versioned(asset.body.toString()));
  asset.etag = '"' + digest(asset.body) + '"';
}
const html = versioned(fs.readFileSync(path.join(ROOT, 'studio/remote/index.html'), 'utf8'));
function sendBytes(req, res, { body, contentType, etag }, cache) {
  res.setHeader('Cache-Control', cache);
  res.setHeader('ETag', etag);
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}
function previewSource(item, asset, variant) {
  if (asset === 'image' && item.hasFrame && ['mini','view'].includes(variant)) return path.join(dir(item), item.id + '.jpg');
  requireIt(item.completed);
  if (asset === 'cover' && item.kind!=='clip' && item.plan?.shots && variant === 'thumb')
    return path.join(dir(item), 'out', 'cover-3x4.jpg');
  const i = Number(asset.slice(-1));
  requireIt(
    asset.startsWith('result') &&
      item.outputs?.[i] &&
      (item.kind === 'image' || (item.kind === 'clip' && variant === 'thumb')),
  );
  return outFile(item, i);
}
async function warm(item) {
  const jobs = [];
  if (item.hasFrame) jobs.push(['image', 'mini']);
  if (item.completed) {
    jobs.push([item.kind!=='clip' && item.plan?.shots ? 'cover' : 'result0', 'thumb']);
    if (item.kind === 'image') item.outputs.forEach((_, i) => jobs.push(['result' + i, 'view']));
  }
  for (const [asset, variant] of jobs) {
    try {
      await preview(previewSource(item, asset, variant), variant);
    } catch {}
  }
}
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  try {
    const p = new URL(req.url, 'http://localhost').pathname;
    const reading = req.method === 'GET' || req.method === 'HEAD';
    if (reading && publicAssets.has(p)) {
      return sendBytes(
        req,
        res,
        publicAssets.get(p),
        req.url === p + '?v=' + version
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=0, must-revalidate',
      );
    }
    let b = {};
    const token = req.headers.cookie?.match(/(?:^|; )vm=([\w-]+)/)?.[1] || '';
    if (req.method === 'POST') {
      if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json')
        return json(res, 403, { error: '请从工作台操作' });
      let s = '';
      req.setEncoding('utf8');
      for await (const c of req) {
        s += c;
        if (
          s.length >
          (p === '/action' && db.sessions.some((row) => row.token === digest(token) && row.until > Date.now())
            ? 5600000
            : 60000)
        )
          fail('内容过长');
      }
      b = JSON.parse(s);
    }
    if (p === '/login' && req.method === 'POST') {
      const ip = req.headers['cf-connecting-ip'] || 'local',
        now = Date.now();
      const recent = (attempts.get(ip) || []).filter((t) => now - t < 60000);
      if (recent.length > 9) return json(res, 429, { error: '请一分钟后再试' });
      attempts.set(ip, [...recent, now]);
      const code = text(b.code);
      let user;
      if (pinSecret && isPin(code)) {
        const result = checkPin(db, code, pinSecret, ip, now);
        if (result.retry) {
          res.setHeader('Retry-After', result.retry);
          return json(res, 429, { error: '登录码输错次数过多，请在 ' + Math.ceil(result.retry / 60) + ' 分钟后重试' });
        }
        user = result.user;
        if (!user) persist();
      } else {
        const hash = digest(code);
        user = db.users.find((u) => !u.disabled && !u.pin && u.code === hash);
      }
      if (!user) return json(res, 401, { error: '登录码无效或已停用' });
      const value = key();
      db.sessions = db.sessions.filter((s) => s.until > now);
      db.sessions.push({ id: user.id, token: digest(value), until: now + 30 * 86400000 });
      persist();
      res.setHeader(
        'Set-Cookie',
        'vm=' + value + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000',
      );
      return json(res, 200, {});
    }
    const session = db.sessions.find((s) => s.token === digest(token) && s.until > Date.now());
    const user = db.users.find((u) => u.id === session?.id && !u.disabled);
    if (reading && p === '/') {
      if (user) refresh();
      // Bootstrap under the same session and no-store policy as /data to save a full HTTP round trip.
      const initial = JSON.stringify(user ? view(user) : null).replaceAll('<', '\\u003c');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Vary: 'Cookie' });
      res.end(
        req.method === 'HEAD'
          ? undefined
          : html.replace(
              '<!--initial-->',
              () => '<script type="application/json" id="initial">' + initial + '</script>',
            ),
      );
      return;
    }
    if (!user) return json(res, 401, { error: '需要登录' });
    if (p === '/logout' && req.method === 'POST') {
      res.setHeader('Set-Cookie', 'vm=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0');
      db.sessions = db.sessions.filter((s) => s !== session);
      persist();
      return json(res, 200, {});
    }
    if (p === '/data') {
      refresh();
      return json(res, 200, view(user));
    }
    if (p === '/action' && req.method === 'POST') return json(res, 200, await action(user, b));
    if (reading && p === '/guide') return json(res, 200, guidePayload());
    if (reading && p === '/ops') {
      if (!user.groups.includes('puff')) return json(res, 403, { error: '未分配泡芙账号' });
      const part = new URL(req.url, 'http://localhost').searchParams.get('part');
      const sections = ['posts', 'teardowns', 'reviews', 'rules', 'changes', 'accounts'];
      requireIt(sections.includes(part), '栏目不存在');
      const source = read(path.join(HOME, 'puff-ops.json'));
      const counts = Object.fromEntries(sections.map((k) => [k, source[k].length]));
      const local = db.tasks
        .filter(
          (t) => t.action === 'post' && t.group === 'puff' && (user.id === 'admin' || t.actor === user.id),
        )
        .map((t) => ({
          title: db.items.find((i) => i.id === t.item)?.title,
          platform: t.platform === 'dy' ? '抖音' : 'YouTube',
          status: t.receipt ? '已有回执' : t.step,
          work:workLink(t.platform,t.receipt),
          home:t.account.home,
        }))
        .reverse();
      const group=db.groups.find(g=>g.id==='puff');
      const homes=group ? ['dy','yt'].filter(k=>group[k]&&homepage(group,k)).map(k=>({name:group[k],platform:k==='dy'?'抖音':'YouTube',home:homepage(group,k)})) : [];
      const data = {
        homes,
        counts,
        syncedAt: source.syncedAt,
        rows: source[part],
        local: part === 'posts' ? local : [],
      };
      if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Encoding': 'gzip',
          Vary: 'Cookie, Accept-Encoding',
        });
        res.end(gzipSync(JSON.stringify(data)));
        return;
      }
      return json(res, 200, data);
    }
    const asset = p.match(/^\/preview\/([a-z0-9-]+)\/(image|result[0-3]|cover)\/(mini|thumb|view)\.webp$/);
    if (reading && asset) {
      const item = find(user, asset[1]);
      const file = await preview(previewSource(item, asset[2], asset[3]), asset[3]);
      const body = await fs.promises.readFile(file);
      res.setHeader('Vary', 'Cookie');
      return sendBytes(
        req,
        res,
        { body, contentType: 'image/webp', etag: '"' + digest(body) + '"' },
        'private, max-age=3600, must-revalidate',
      );
    }
    const m = p.match(/^\/media\/([a-z0-9-]+)\/(image|result[0-3]|zh|en|cover|zhSheet|enSheet)$/);
    if (m) {
      const item = find(user, m[1]);
      const download = new URL(req.url, 'http://localhost').searchParams.get('download') === '1';
      if (m[2].startsWith('result')) {
        const i = Number(m[2].slice(-1));
        requireIt(item.completed && ['clip', 'image'].includes(item.kind) && item.outputs[i]);
        const ext = item.outputs[i].format;
        res.setHeader('Content-Disposition', (download ? 'attachment' : 'inline') + '; filename="' + item.id + '-' + i + '.' + ext + '"');
        return sendFile(req, res, dir(item), path.basename(outFile(item, i)));
      }
      const media = {
        image: item.id + '.jpg',
        zh: 'out/' + item.id + '.mp4',
        en: 'out/' + item.id + '-en.mp4',
        cover: 'out/cover-3x4.jpg',
        zhSheet: 'out/zh-sheet.jpg',
        enSheet: 'out/en-sheet.jpg',
      };
      if (download) {
        const filename = item.id + '-' + m[2] + path.extname(media[m[2]]);
        res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
      }
      return sendFile(req, res, dir(item), media[m[2]]);
    }
    json(res, 404, { error: '未找到' });
  } catch (e) {
    const msg = e.message.startsWith('UI ')
      ? e.message.slice(3)
      : /^[\u4e00-\u9fa5]/.test(e.message)
        ? e.message.slice(0, 130)
        : '操作失败，请稍后再试';
    json(res, 400, { error: msg });
  }
});
server.listen(Number(process.env.STUDIO_PUBLIC_PORT || 19440), '127.0.0.1', () => {
  void (async () => {
    for (const i of db.items.slice(0, 12).reverse()) await warm(i);
  })();
  console.log('创作台已就绪', server.address().port);
  next();
});
