import { isGrok, price, pool } from './parameters.js';
import {
  requireIt,
  grokEnabled,
  dir,
  db,
  outFile,
  ref,
  persist,
  grokAccount,
  digest,
  mediaRun,
  ROOT,
  fail,
  account,
  binding,
  selectedFile,
} from './store.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { ego } from './ego.mjs';
import { prompt } from './story.mjs';
import { verify } from './output.mjs';
import { checksum, rawPath, languages } from './recovery.mjs';
import { workLink } from './accounts.mjs';

async function generate(item, job, step, lang) {
  const { params } = item,
    image = item.kind === 'image';
  const grok = isGrok(params);
  if (grok) {
    requireIt(grokEnabled, 'Grok 暂未绑定');
    if (image) {
      requireIt(
        item.confirmed?.grokRuns === 1 &&
          item.confirmed.count === params.count &&
          item.confirmed.ratio === params.ratio,
        '请先确认 Grok 生图参数',
      );
    } else {
      requireIt(
        item.confirmed?.grokRuns && item.confirmed.revision === item.plan.revision,
        '请先核对 Grok 视频用量',
      );
    }
  }
  const tmp = fs.mkdtempSync(path.join(dir(item), 'transfer-'));
  try {
    const temp = path.join(tmp, 'incoming');
    const chosen =
      item.usedTest && db.items.find((x) => x.id === item.usedTest && x.parent === item.id && x.completed);
    if (item.usedTest) requireIt(chosen, '所选首帧已不可用');
    const input = chosen
      ? outFile(chosen)
      : item.hasFrame
        ? path.join(dir(item), item.id + '.jpg')
        : item.character || lang
          ? ref
          : undefined;
    const part = lang ? ((item.parts ??= {})[lang] ??= {}) : null;
    const restore = lang ? part.restore : job.action === 'restore' ? item.restore : undefined;
    if (input && !restore) requireIt(fs.existsSync(input), '缺少参考图');
    const id = job.id + (lang ? '-' + lang : '');
    if (part && !restore) {
      requireIt(
        !part.uncertain && !part.hash && (!job.resume || job.resume.create.includes(lang)),
        '未确认重新生成，已停止',
      );
      part.uncertain = true;
      persist();
    }
    const result = await ego(
      {
        restore,
        type: image ? (grok ? 'grokImage' : 'image') : grok ? 'grokVideo' : 'video',
        profile: grok ? grokAccount.profile : 'paofu',
        ...(grok ? { identity: grokAccount.identity, approved: !restore } : {}),
        input,
        params,
        id,
        limit: price(params),
        output: temp,
        prompt: item.plan?.shots
          ? prompt(item.plan, lang || 'zh', item.params)
          : item.flowPrompt || item.title,
      },
      step,
      ({ generated, actual, cost, ids, project }) => {
        if (ids?.length === params.count && project) {
          (part || item).restore = { project, ids, actual, cost };
          if (part) part.uncertain = false;
        }
        job.generated = true;
        item.receipts ??= [];
        item.receipts.push({ lang, generated, actual, cost, at: Date.now() });
        if (image && !grok && !db.usage.some((e) => e.id === id))
          db.usage.push({ id, pool: pool(params), count: generated, at: Date.now() });
        else if (grok) db.grokDirty = true;
        else if (!image) db.balanceDirty = true;
        persist();
      },
    ).catch((e) => {
      if (grok && !restore) db.grokDirty = true;
      if (part && !restore && e.uncertain === false) part.uncertain = false;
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
      part.hash = checksum(rawPath(dir(item), lang));
      part.uncertain = false;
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
      item.restore ||
      item.parts?.[lang]?.restore ||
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
  if (plan.mode === 'dub') {
    step('先校验两版配音时长，复用已缓存的声音');
    try {
      await mediaRun(path.join(ROOT, '.venv/bin/python'), [
        path.join(ROOT, 'studio/creator/render.py'),
        film,
        '--check-voices',
      ]);
    } catch (e) {
      const match = e.stderr?.match(/VOICE_TOO_LONG (zh|en) (\d+)/);
      if (match)
        fail(
          '第 ' + match[2] + ' 镜' + (match[1] === 'zh' ? '中文' : '英文') + '配音超时，请复制分镜缩短台词。',
        );
      fail('配音预检失败，请管理员核对配音服务后续作。');
    }
  }
  if (plan.puff) {
    const langs = languages(plan);
    // Check all retained files before spending anything on a missing language.
    for (const lang of langs) {
      const part = item.parts?.[lang];
      if (part?.hash && fs.existsSync(rawPath(film, lang)))
        requireIt(checksum(rawPath(film, lang)) === part.hash, '已存原片发生变化，请管理员核对');
    }
    for (const lang of [...langs].sort(
      (a, b) => Number(!!item.parts?.[b]?.restore) - Number(!!item.parts?.[a]?.restore),
    )) {
      const name = lang === 'zh' ? '中文' : '英文';
      const part = item.parts?.[lang];
      if (part?.hash && fs.existsSync(rawPath(film, lang))) {
        step('沿用' + name + '原片');
        continue;
      }
      if (part?.restore) step('只取回' + name + '原片');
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
  const group = db.groups.find((g) => g.id === t.group);
  requireIt(
    t.binding === binding(group, t.platform) && JSON.stringify(dest) === JSON.stringify(t.account),
    '账号已调整，未上传',
  );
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
  t.receipt = workLink(t.platform, result.receipt) ? result.receipt : '';
  if (!t.receipt) {
    t.state = 'unknown';
    step('已提交，待核实作品编号');
  }
}

export { generate, produce, post };
