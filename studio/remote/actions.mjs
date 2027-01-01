import {
  requireIt,
  db,
  key,
  persist,
  text,
  digest,
  fail,
  activeDraft,
  grokEnabled,
  find,
  dir,
  mediaRun,
  ROOT,
  outFile,
  savePlanWithRoot,
  files,
  account,
  binding,
  destination,
  selectedFile,
} from './store.mjs';
import { douyinHome } from './accounts.mjs';
import { syncGrok, lastSync, syncBalance, queue } from './queue.mjs';
import { normalized, isGrok, pool } from './parameters.js';
import { checkGrokApproval } from './grok.mjs';
import { quota } from './quota.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { draftClip, enhanceImagePrompt } from './story.mjs';
import { randomBytes } from 'node:crypto';
import { draft, read } from '../creator/plan.mjs';
import { continuation } from './recovery.mjs';
import { revise } from './revisions.mjs';
import { applyGate } from '../../tools/pipeline-lib.mjs';
import { editStory } from './story-actions.mjs';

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
    requireIt(
      !db.tasks.some((t) => t.group === g.id && t.action === 'post' && t.state === 'running'),
      '账号正在发布，请完成后再修改绑定',
    );
    patch.dyHome = douyinHome(text(b.dyHome || '', 500));
    requireIt(Boolean(patch.dyHome) === Boolean(patch.dy), '请同时填写抖音昵称及完整主页链接');
    Object.assign(g, patch, { version: key() });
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
async function action(user, b) {
  if (['invite', 'group', 'grant', 'record'].includes(b.op)) return adminChange(user, b);
  if (b.op === 'refreshGrok') {
    await syncGrok();
    return {};
  }
  if (b.op === 'refresh') {
    requireIt(Date.now() - lastSync > 60000, '刚刚同步过，请稍后刷新');
    await syncBalance();
    return {};
  }
  if (b.op === 'clip') fail('请刷新页面，确认分镜后再生成视频');
  if (['image', 'draft'].includes(b.op)) {
    requireIt(!activeDraft.has(user.id), '正在生成分镜');
    requireIt(
      db.tasks.filter((t) => t.actor === user.id && ['running', 'waiting'].includes(t.state)).length < 3,
      '请等待前面的任务完成',
    );
    const kind = b.op === 'draft' ? b.mode : 'image';
    requireIt(b.op === 'image' || ['cards', 'puff', 'clip'].includes(kind), '请选择创作类型');
    const topic = text(b.topic, ['puff', 'cards'].includes(kind) ? 200 : 3000);
    requireIt(topic, '请填写创意');
    const params = normalized(kind, b.params, true);
    if (isGrok(params)) requireIt(grokEnabled, 'Grok 暂未绑定，请联系管理员');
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
        const clipNotes = kind === 'clip' ? text(b.notes || '', 1500) : '';
        const script = kind === 'clip' ? await draftClip(topic, params, clipNotes) : null;
        const item = {
          ...base,
          id: kind + '-' + randomBytes(8).toString('hex'),
          title: script?.title || topic,
          plan: script ? { ...script, revision: key() } : undefined,
          character: !frame && b.character === true,
          state: script ? 'draft' : 'making',
        };
        fs.mkdirSync(dir(item));
        try {
          await addFrame(item);
          if (kind === 'image') {
            if (isGrok(params)) {
              item.confirmed = {
                by: user.id,
                at: Date.now(),
                grokRuns: b.grokRuns,
                count: params.count,
                ratio: params.ratio,
              };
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
        if (script) persist();
        else queue(item, user, kind, { params });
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
      const id = path.basename(savePlanWithRoot(plan, user));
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
    const resume = continuation(item, film);
    requireIt(
      resume &&
        !resume.blocked.length &&
        b.confirm === true &&
        b.revision === item.plan.revision &&
        b.credits === resume.credits &&
        JSON.stringify(b.resume) === JSON.stringify(resume),
      '续作内容已变，请刷新后核对',
    );
    requireIt(
      read(path.join(film, 'creator.json')).revision === item.confirmed.revision,
      '已批准分镜发生变化',
    );
    checkGrokApproval(grokEnabled, item.params, resume.grokRuns, b);
    requireIt(
      !resume.credits || !db.balance || db.balanceDirty || db.balance.credits >= resume.credits,
      '当前点数不足',
    );
    item.state = 'making';
    queue(item, user, 'build', { params: item.params, resume });
    return { id: item.id };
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
  if (['revise', 'annotate', 'reviseFromReview'].includes(b.op)) return revise(user, b, item, film);
  if (b.op === 'approve') {
    requireIt(item.state === 'done' && b.confirm === true);
    if (item.kind === 'clip') {
      requireIt(
        Number.isInteger(b.pick) && item.outputs[b.pick] && b.heard?.includes('zh'),
        '请选择并确认审片',
      );
      item.pick = b.pick;
      item.plan = { ...item.plan, title: text(b.title, 30), copy: text(b.copy, 700) };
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
    const group = db.groups.find((g) => g.id === b.group);
    requireIt(
      target.name === b.name && binding(group, b.platform) === b.binding,
      '账号已更改，请刷新后重新确认',
    );
    requireIt(
      !db.tasks.some(
        (t) =>
          t.item === item.id &&
          t.action === 'post' &&
          t.platform === b.platform &&
          t.state !== 'failed' &&
          (!t.account ||
            destination(t.account, t.platform) === destination(target, b.platform) ||
            (b.platform === 'dy' && !t.account.home && t.account.profile === target.profile)),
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
  } else return editStory(user, b, item, film);
  return { id: item.id };
}

export { action };
