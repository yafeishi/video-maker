import {
  dir,
  db,
  outFile,
  mediaRun,
  requireIt,
  savePlanWithRoot,
  files,
  key,
  persist,
  text,
  activeDraft,
} from './store.mjs';
import { copyVoices } from './recovery.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { read } from '../creator/plan.mjs';
import { shotAtTime } from './review-helpers.js';
import { actualCues } from './summary.mjs';
import { reviseStoryPlan } from './story.mjs';

async function inheritAssets(item, copy) {
  const film = dir(item),
    id = copy.id;
  if (item.plan.mode === 'dub') copyVoices(film, dir(copy));
  const chosenTest =
    item.usedTest && db.items.find((x) => x.id === item.usedTest && x.parent === item.id && x.completed);
  if (chosenTest && fs.existsSync(outFile(chosenTest))) {
    await mediaRun('ffmpeg', [
      '-v',
      'error',
      '-i',
      outFile(chosenTest),
      '-frames:v',
      '1',
      '-q:v',
      '2',
      path.join(dir(copy), id + '.jpg'),
    ]);
    copy.hasFrame = true;
  } else if (item.hasFrame) {
    fs.copyFileSync(path.join(film, item.id + '.jpg'), path.join(dir(copy), id + '.jpg'));
    copy.hasFrame = true;
  }
}
async function revise(user, b, item, film) {
  if (b.op === 'revise') {
    requireIt(item.plan?.shots);
    const clip = item.kind === 'clip';
    const id = clip
      ? 'clip-' + randomBytes(8).toString('hex')
      : path.basename(savePlanWithRoot(item.plan, user));
    if (clip) fs.mkdirSync(path.join(files, id));
    const copy = {
      id,
      kind: item.kind,
      owner: user.id,
      title: item.title,
      created: Date.now(),
      params: item.params,
      character: item.character,
      state: 'draft',
      plan: clip ? { ...item.plan, revision: key() } : read(path.join(files, id, 'creator.json')),
    };
    await inheritAssets(item, copy);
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
    const allowedTracks =
      item.kind === 'clip'
        ? (item.outputs || []).map((_, k) => 'result' + k)
        : item.plan?.puff
          ? ['zh', 'en']
          : ['zh'];
    const track =
      typeof b.track === 'string' && allowedTracks.includes(b.track) ? b.track : allowedTracks[0] || 'zh';
    const lang = track === 'en' ? 'en' : 'zh';
    const rawTags = Array.isArray(b.tags) ? b.tags : [];
    const tags = [
      ...new Set(
        rawTags
          .slice(0, 5)
          .map((x) => text(String(x || ''), 20))
          .filter(Boolean),
      ),
    ];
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
    requireIt(
      item.plan?.shots && item.completed && item.kind !== 'image',
      '当前作品暂不支持按标注新建修改版',
    );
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
    const id = clip
      ? 'clip-' + randomBytes(8).toString('hex')
      : path.basename(savePlanWithRoot(finalPlan, user));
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
    await inheritAssets(item, copy);
    db.items.unshift(copy);
    persist();
    return { id, aiRevised: !!revisedPlan, ...(warning ? { warning } : {}) };
  }
}

export { revise };
