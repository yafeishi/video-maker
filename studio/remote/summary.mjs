import { read } from '../creator/plan.mjs';
import path from 'node:path';
import { dir, db, destination, outFile, grokEnabled, safeUser, allowed, binding } from './store.mjs';
import { framePrompt } from './story.mjs';
import { homepage, workLink } from './accounts.mjs';
import { continuation } from './recovery.mjs';
import { tiny } from './previews.mjs';
import { quota } from './quota.mjs';
import { grokStatus } from './grok.mjs';

const stages = {
  draft: '分镜待确认',
  image: '图片已就绪',
  done: '待审片',
  approved: '可发布',
  failed: '需要处理',
};
function actualCues(item) {
  if (!item?.completed || item.kind !== 'cards') return undefined;
  for (const folder of ['', 'out']) {
    try {
      const { cues } = read(path.join(dir(item), folder, 'events.json'));
      if (
        Array.isArray(cues) &&
        cues.length &&
        cues.every(
          (cue, i) =>
            Number.isFinite(cue?.t0) &&
            Number.isFinite(cue.t1) &&
            cue.t0 >= 0 &&
            cue.t1 > cue.t0 &&
            (!i || cue.t0 >= cues[i - 1].t1 - 0.001),
        )
      ) {
        return cues.map(({ t0, t1 }) => ({ t0, t1 }));
      }
    } catch {
      /* Older renders may only have out/events.json. */
    }
  }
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
      account: t.account?.name || '账号信息缺失',
      destination: t.account ? destination(t.account, t.platform) : '',
      home: t.account?.home || (t.platform === 'yt' ? homepage(t.account || {}, 'yt') : ''),
      work: workLink(t.platform, t.receipt),
      retryable: t.state === 'failed',
      state: t.state,
      receipt: t.receipt || '',
      step: t.step,
    }));
  return {
    archived: !!item.archived,
    character: item.character,
    review: item.review,
    workingCopy: item.state === 'draft' && !item.review ? item.edits?.[user.id] : undefined,
    testId: item.testId,
    parent: item.parent,
    usedTest: item.usedTest,
    annotations: item.annotations || [],
    revisionNotes: item.revisionNotes,
    cues: actualCues(item),
    hasPrevPlan: !!(item.prevPlan?.shots && (!item.prevPlanFor || item.prevPlanFor === item.plan?.revision)),
    recoverable,
    recovery: pending ? undefined : continuation(item, dir(item)),
    uncertain: jobs.some((t) => t.state === 'unknown'),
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
    ...(error
      ? { error: user.id === 'admin' ? error : item.feedback || '需要管理员核对，请稍后回来查看。' }
      : {}),
  };
}
function view(user) {
  const admin = user.id === 'admin';
  return {
    quota: quota(db),
    grok: grokEnabled ? grokStatus(db) : null,
    balance: db.balance,
    balanceDirty: db.balanceDirty,
    me: safeUser(user),
    items: db.items.filter((i) => allowed(user, i)).map((i, index) => summary(i, user, index < 4)),
    groups: db.groups
      .filter((g) => user.groups.includes(g.id))
      .map((g) => ({
        ...(admin ? g : { id: g.id, label: g.label, dy: g.dy, yt: g.yt }),
        bindings: Object.fromEntries(
          ['dy', 'yt'].map((k) => [
            k,
            {
              version: binding(g, k),
              destination: destination(g, k),
              home: homepage(g, k),
            },
          ]),
        ),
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

export { syncTestFrame, actualCues, view };
