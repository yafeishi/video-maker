import {
  requireIt,
  text,
  key,
  persist,
  ROOT,
  ref,
  activeDraft,
  db,
  dir,
  grokEnabled,
  fail,
} from './store.mjs';
import { validateStory, reviewStory, reviseStoryPlan, framePrompt, enhanceImagePrompt } from './story.mjs';
import { savePlan, read } from '../creator/plan.mjs';
import path from 'node:path';
import { syncTestFrame } from './summary.mjs';
import sharp from 'sharp';
import { normalized } from './parameters.js';
import { quota } from './quota.mjs';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { queue } from './queue.mjs';
import { checkGrokApproval } from './grok.mjs';
import { applyGate } from '../../tools/pipeline-lib.mjs';

async function editStory(user, b, item, film) {
  if (['saveStory', 'inspect', 'editStory', 'testFrame', 'make', 'reviseStory', 'undoStory'].includes(b.op)) {
    requireIt(
      item.state === 'draft' && item.plan?.shots && b.revision === item.plan.revision,
      '分镜已更新，请刷新后重试',
    );
  }
  if (b.op === 'autosave') {
    requireIt(
      item.state === 'draft' && !item.review && item.plan?.shots && b.revision === item.plan.revision,
      '分镜已更新，暂存未同步',
    );
    requireIt((item.edits?.[user.id]?.version || '') === b.version, '其他页面有新草稿，请核对后手动保存');
    const c = b.changes;
    requireIt(
      c &&
        JSON.stringify(c).length <= 22000 &&
        Array.isArray(c.shots) &&
        c.shots.length >= 2 &&
        c.shots.length <= 16,
      '草稿过长',
    );
    // Allow incomplete fields, but keep the validated plan and approval ticket entirely separate.
    const strings = (obj, keys) => Object.fromEntries(keys.map((k) => [k, text(obj[k] ?? '', 1500)]));
    const fields = strings(c, ['title', 'copy', 'titleEn', 'copyEn']);
    fields.shots = c.shots.map((s) => ({
      ...strings(s, ['camera', 'visual', 'sound', 'speaker', 'zh', 'en']),
      duration: Number.isFinite(s.duration) ? s.duration : 0,
      enDuration: Number.isFinite(s.enDuration) ? s.enDuration : 0,
    }));
    item.edits ??= {};
    const version = key();
    item.edits[user.id] = { version, changes: fields };
    persist();
    return { version };
  }
  if (b.op === 'saveStory' || b.op === 'inspect') {
    const { title, titleEn, copy, copyEn, shots } = b.changes;
    const plan = validateStory({ ...item.plan, title, titleEn, copy, copyEn, shots });
    if (item.kind === 'clip') item.plan = { ...plan, revision: key() };
    else {
      savePlan(ROOT, film, { ...plan, revision: item.plan.revision });
      item.plan = read(path.join(film, 'creator.json'));
    }
    delete item.prevPlan;
    delete item.prevPlanFor;
    syncTestFrame(item);
    item.title = plan.title;
    item.review = b.op === 'inspect' ? { ...reviewStory(item), ticket: key() } : undefined;
    if (item.review && item.kind !== 'cards' && (item.hasFrame || item.character || item.plan.puff)) {
      const current = item.review;
      const source = item.hasFrame ? path.join(film, item.id + '.jpg') : ref;
      const { width, height } = await sharp(source)
        .metadata()
        .catch(() => ({}));
      const [w, h] = item.params.ratio.split(':').map(Number);
      if (!width || !height) current.warnings.push('无法读取参考图，请换图或联系管理员核对。');
      else if (Math.abs((width * h) / (height * w) - 1) > 0.05)
        current.warnings.push(
          '原参考图 ' +
            width +
            ' × ' +
            height +
            ' 与视频 ' +
            item.params.ratio +
            ' 画幅不同。请检查裁切，建议先试一张同画幅首帧。',
        );
    }
    persist();
    return { id: item.id };
  }
  if (b.op === 'editStory') {
    delete item.review;
    persist();
    return { id: item.id };
  }
  if (b.op === 'reviseStory') {
    requireIt(!activeDraft.has(user.id), '正在处理分镜，请稍候');
    const instruction = text(b.instruction || '', 500);
    const useNotes =
      b.useNotes === true && Array.isArray(item.revisionNotes) && item.revisionNotes.length > 0;
    requireIt(instruction || useNotes, '请填写修改意见');
    const expectedRevision = item.plan.revision;
    const snapshot = b.changes
      ? validateStory({
          ...item.plan,
          title: b.changes.title,
          titleEn: b.changes.titleEn,
          copy: b.changes.copy,
          copyEn: b.changes.copyEn,
          shots: b.changes.shots,
        })
      : structuredClone(item.plan);
    activeDraft.add(user.id);
    try {
      const revised = await reviseStoryPlan(snapshot, {
        instruction,
        annotations: useNotes ? item.revisionNotes : [],
      });
      requireIt(!user.disabled, '权限已撤销');
      requireIt(
        item.state === 'draft' && item.plan?.revision === expectedRevision,
        '分镜已更新，请刷新后重试',
      );
      requireIt(
        !db.tasks.some((t) => t.item === item.id && ['running', 'waiting'].includes(t.state)),
        '任务仍在进行',
      );
      item.prevPlan = snapshot;
      if (item.kind === 'clip') item.plan = { ...revised, revision: key() };
      else {
        savePlan(ROOT, film, { ...revised, revision: item.plan.revision });
        item.plan = read(path.join(film, 'creator.json'));
      }
      item.prevPlanFor = item.plan.revision;
      syncTestFrame(item);
      item.title = revised.title;
      delete item.review;
      persist();
      return { id: item.id };
    } finally {
      activeDraft.delete(user.id);
    }
  }
  if (b.op === 'undoStory') {
    requireIt(
      item.prevPlan?.shots && (!item.prevPlanFor || item.prevPlanFor === item.plan.revision),
      '没有可撤回的上一版分镜',
    );
    const restored = validateStory(item.prevPlan);
    if (item.kind === 'clip') item.plan = { ...restored, revision: key() };
    else {
      savePlan(ROOT, film, { ...restored, revision: item.plan.revision });
      item.plan = read(path.join(film, 'creator.json'));
    }
    delete item.prevPlan;
    delete item.prevPlanFor;
    syncTestFrame(item);
    item.title = restored.title;
    delete item.review;
    persist();
    return { id: item.id };
  }
  if (b.op === 'testFrame') {
    requireIt(!activeDraft.has(user.id), '正在处理分镜或首帧');
    requireIt(
      db.tasks.filter((t) => t.actor === user.id && ['running', 'waiting'].includes(t.state)).length < 3,
      '请等待前面的任务完成',
    );
    requireIt(
      item.review && item.kind !== 'cards' && b.ticket === item.review.ticket && b.confirm === true,
      '请先核对分镜',
    );
    const old = db.items.find((x) => x.id === item.testId);
    requireIt(
      !old ||
        (old.state === 'failed' &&
          !old.restore &&
          !db.tasks.some((t) => t.item === old.id && t.state === 'unknown')),
      '首帧已提交，请勿重复操作',
    );
    const params = normalized('image', { ratio: item.params.ratio, size: '1K', count: 1, thinking: '高' });
    const q = quota(db).find((q) => q.name === '1K');
    requireIt(!q.limit || q.used + q.pending < q.limit, '1K 生图额度不足');
    const expectedRevision = item.plan.revision;
    const expectedTicket = item.review.ticket;
    const rawFramePrompt = framePrompt(item);
    activeDraft.add(user.id);
    try {
      const flowPrompt = await enhanceImagePrompt(rawFramePrompt, {
        hasRef: !!item.hasFrame,
        puff: !!(item.plan.puff || item.character),
        isFirstFrame: true,
        ratio: params.ratio,
      });
      requireIt(!user.disabled, '权限已撤销');
      requireIt(
        item.state === 'draft' &&
          item.plan?.revision === expectedRevision &&
          item.review?.ticket === expectedTicket,
        '分镜已更新，请刷新后重试',
      );
      requireIt(
        !db.tasks.some((t) => t.item === item.id && ['running', 'waiting'].includes(t.state)),
        '任务仍在进行',
      );
      const latest = db.items.find((x) => x.id === item.testId);
      requireIt(!latest || (latest.state === 'failed' && !latest.restore), '首帧已提交，请勿重复操作');
      const q2 = quota(db).find((q) => q.name === '1K');
      requireIt(!q2.limit || q2.used + q2.pending < q2.limit, '1K 生图额度不足');
      const test = {
        id: 'image-' + randomBytes(8).toString('hex'),
        owner: item.owner,
        kind: 'image',
        created: Date.now(),
        title: rawFramePrompt,
        flowPrompt,
        parent: item.id,
        parentRevision: expectedRevision,
        params,
        character: !!(item.plan.puff || item.character),
        hasFrame: item.hasFrame,
        state: 'making',
      };
      fs.mkdirSync(dir(test));
      if (item.hasFrame)
        fs.copyFileSync(path.join(film, item.id + '.jpg'), path.join(dir(test), test.id + '.jpg'));
      db.items.unshift(test);
      item.testId = test.id;
      queue(test, user, 'image', { params });
      return { id: item.id };
    } finally {
      activeDraft.delete(user.id);
    }
  }
  if (b.op === 'make') {
    const checked = reviewStory(item);
    checkGrokApproval(grokEnabled, item.params, checked.grokRuns, b);
    requireIt(
      item.review &&
        b.confirm === true &&
        item.review.ticket === b.ticket &&
        b.credits === checked.credits &&
        !b.changes &&
        JSON.stringify(checked.prompts) === JSON.stringify(item.review.prompts),
      '请重新核对脚本和点数',
    );
    const test = db.items.find((x) => x.id === item.testId);
    if (test) {
      requireIt(['image', 'failed'].includes(test.state), '首帧还在生成，请稍候');
      requireIt(
        b.frameChoice === 'original' ||
          (b.frameChoice === 'test' &&
            test.completed &&
            (!test.parentRevision || test.parentRevision === item.plan.revision)),
        '请选择与当前分镜匹配的首帧',
      );
    }
    if (checked.credits) {
      requireIt(!db.balance || db.balanceDirty || db.balance.credits >= checked.credits, '当前点数不足');
    }
    if (
      item.kind !== 'cards' &&
      !(test && b.frameChoice === 'test') &&
      (item.hasFrame || item.character || item.plan.puff)
    )
      requireIt(
        fs.existsSync(item.hasFrame ? path.join(film, item.id + '.jpg') : ref),
        '无法读取参考图，请重新选图',
      );
    if (item.kind !== 'clip') {
      applyGate(film, 'set', { to: 'remix_pending_review' });
      applyGate(film, 'approve-a', { by: user.name, note: '网页确认脚本和制作预览' });
    }
    if (test && b.frameChoice === 'test') item.usedTest = test.id;
    item.state = 'making';
    if (item.kind === 'puff') item.parts = {};
    item.confirmed = {
      by: user.id,
      at: Date.now(),
      credits: checked.credits,
      grokRuns: checked.grokRuns,
      revision: item.plan.revision,
    };
    delete item.review;
    queue(item, user, item.kind === 'clip' ? 'clip' : 'build', { params: item.params });
  } else fail('未知操作');
  return { id: item.id };
}

export { editStory };
