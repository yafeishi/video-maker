import { requireIt, db, key, persist, grokAccount, fail, grokEnabled, progress, allowed } from './store.mjs';
import { taskResource, firstAvailable } from './scheduling.mjs';
import { ego } from './ego.mjs';
import { languages } from './recovery.mjs';
import { generate, produce, post } from './worker.mjs';
import { warm } from './assets.mjs';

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
const busy = new Set();
const flow = 'profile:paofu',
  grok = 'profile:' + grokAccount?.profile;
const available = (resource) => !busy.has(resource) && !firstAvailableFor(resource);
function firstAvailableFor(resource) {
  return db.tasks.some(
    (t) =>
      t.state === 'waiting' &&
      taskResource(
        t,
        db.items.find((i) => i.id === t.item),
        grokAccount?.profile,
      ) === resource,
  );
}
let lastSync = 0;
async function syncBalance() {
  requireIt(available(flow), '后台正在制作，稍后会自动更新');
  busy.add(flow);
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
    busy.delete(flow);
    setImmediate(next);
  }
}
let lastGrok = 0;
async function syncGrok() {
  requireIt(grokEnabled, 'Grok 暂未绑定');
  requireIt(available(grok), '正在制作，稍后再刷新');
  requireIt(Date.now() - lastGrok > 60000, '刚刚同步过，请稍后刷新');
  lastGrok = Date.now();
  busy.add(grok);
  try {
    const { usage } = await ego({
      type: 'grokUsage',
      id: key().slice(0, 12),
      profile: grokAccount.profile,
      identity: grokAccount.identity,
    });
    requireIt(Number.isFinite(usage?.percent), '未读到 Grok 订阅用量');
    db.grokUsage = {
      plan: usage.plan,
      percent: usage.percent,
      reset: usage.reset,
      included: usage.included,
      at: Date.now(),
    };
    db.grokDirty = false;
  } catch {
    db.grokDirty = true;
    fail('无法核对 Grok 订阅，请管理员检查登录状态');
  } finally {
    persist();
    busy.delete(grok);
    setImmediate(next);
  }
}
function refresh() {
  if (
    available(flow) &&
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
      item.state = 'failed';
      // Older tasks had no per-language checkpoint. Do not infer that no charge occurred.
      if (item.kind === 'puff' && !item.parts)
        item.parts = Object.fromEntries(languages(item.plan).map((lang) => [lang, { uncertain: true }]));
    }
  }
  persist();
}
async function next() {
  const selected = firstAvailable(db, busy, grokAccount?.profile);
  if (!selected) return;
  const { task: t, item, resource } = selected;
  if (resource === 'invalid') {
    t.state = 'failed';
    t.step = item ? '发布账号记录不完整，请重新确认' : '找不到对应作品，请管理员检查任务';
    persist();
    setImmediate(next);
    return;
  }
  busy.add(resource);
  const user = db.users.find((u) => u.id === t.actor);
  const step = (s) => {
    t.step = s;
    progress();
  };
  try {
    requireIt(user && !user.disabled && allowed(user, item), '权限已撤销');
    t.state = 'running';
    t.step = '正在准备';
    persist();
    setImmediate(next);
    if (['clip', 'image', 'restore'].includes(t.action)) await generate(item, t, step);
    else if (t.action === 'build') await produce(item, t, step);
    else await post(item, t, step, user);
    if (item.completed) void warm(item);
    if (t.action === 'build' && item.completed) {
      for (const prior of db.tasks.filter(
        (x) => x.item === item.id && x.state === 'unknown' && x.action === 'build',
      )) {
        prior.state = 'done';
        prior.step = '已续作完成';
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
    if (t.action === 'post')
      t.step =
        t.state === 'unknown' ? '提交结果不确定，请管理员核实，勿重复发布' : '未点击发布，可排查后重试';
    if (t.action !== 'post') item.state = 'failed';
  } finally {
    persist();
    busy.delete(resource);
    setImmediate(next);
  }
}

export { queue, syncGrok, lastSync, syncBalance, refresh, next };
