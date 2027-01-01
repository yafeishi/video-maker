import { normalizeDurations, validShotCount } from './timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { normalizeBrief, normalizeStatus } from '../config.mjs';

const base = (process.env.MAGPIE_BASE_URL || 'http://127.0.0.1:3425/v1').replace(/\/$/, '');
const model = process.env.STUDIO_MODEL || 'group/flash';
const headers = { 'Content-Type': 'application/json' };
if (process.env.MAGPIE_API_KEY) headers.Authorization = 'Bearer ' + process.env.MAGPIE_API_KEY;
export async function capabilities() {
  try {
    const res = await fetch(base + '/models', {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    const entry = (await res.json()).data?.find((m) => m.id === model);
    return { model, available: !!entry, vision: !!entry?.modalities?.input?.includes('image') };
  } catch {
    return { model, available: false, vision: false };
  }
}

const modes = ['sync', 'dub', 'cards', 'footage'];
const platforms = ['抖音', '视频号', '小红书', 'X'];
function field(value, size, label, required = true) {
  if (typeof value !== 'string' || value.trim().length > size || (required && !value.trim()))
    throw new Error(label + '请填写' + (required ? ' 1–' : '不超过 ') + size + ' 字');
  return value.trim();
}
export function concept(data) {
  const { mode, seconds, platform } = data;
  if (!modes.includes(mode)) throw new Error('请选择制作方式');
  const puff = ['sync', 'dub'].includes(mode);
  if (!(puff ? [8, 10, 15] : [15, 30, 45, 60]).includes(seconds)) throw new Error('请选择目标时长');
  if (!puff && !platforms.includes(platform)) throw new Error('请选择平台');
  return {
    mode,
    seconds,
    puff,
    platform: puff ? '抖音 + YouTube Shorts' : platform,
    topic: field(data.topic, 200, '选题'),
    audience: field(data.audience || '', 120, '受众', false),
    notes: field(data.notes || '', 1500, '参考拆解', false),
  };
}
export function validate(data) {
  const c = concept(data);
  const title = field(data.title, 50, '封面标题');
  const titleEn = c.puff ? field(data.titleEn, 90, '英文标题') : '';
  const copy = field(data.copy, 700, '发布文案');
  const copyEn = c.puff ? field(data.copyEn, 700, '英文文案') : '';
  if (!validShotCount(data.shots, c.seconds)) throw new Error('需要 2–16 段分镜');
  const shots = data.shots.map((s, i) => {
    const speaker = c.puff ? s.speaker : '旁白';
    if (c.puff && !['泡芙', '爸爸'].includes(speaker)) throw new Error('请选择说话角色');
    const duration = s.duration;
    if (!Number.isFinite(duration) || duration < 0.5 || duration > 20)
      throw new Error('每段时长应在 0.5–20 秒之间');
    const zh = field(s.zh, 64, '中文台词'),
      en = c.puff ? field(s.en, 120, '英文台词') : '';
    if (c.puff && (!/[\u3400-\u9fff]/u.test(zh) || !/[a-z]/i.test(en) || /[\u3400-\u9fff]/u.test(en)))
      throw new Error('第 ' + (i + 1) + ' 段请分别填写中文和英文台词');
    const enDuration = c.puff ? (s.enDuration ?? duration) : duration;
    if (!Number.isFinite(enDuration) || enDuration < 0.5 || enDuration > 20)
      throw new Error('英文每段时长应在 0.5–20 秒之间');
    if (c.mode === 'dub' && enDuration !== duration)
      throw new Error('固定声线共用底片，每镜中英文时长必须相同');
    return {
      speaker,
      duration,
      enDuration,
      zh,
      en,
      camera: field(s.camera || '', 80, '景别和运镜', false),
      sound: field(s.sound || '', 100, '声音', false),
      visual: field(s.visual, 300, '画面指令'),
    };
  });
  if (c.puff && !shots.some((s) => s.speaker === '泡芙')) throw new Error('两版都必须有泡芙本人说出的台词');
  if (c.puff && shots[0].speaker !== '爸爸') throw new Error('泡芙日更开场请让爸爸先开口');
  if (Math.abs(shots.reduce((sum, s) => sum + s.duration, 0) - c.seconds) > 0.05)
    throw new Error('各段时长相加应为 ' + c.seconds + ' 秒');
  if (Math.abs(shots.reduce((sum, s) => sum + s.enDuration, 0) - c.seconds) > 0.05)
    throw new Error('英文各段时长相加应为 ' + c.seconds + ' 秒');
  return { ...c, title, titleEn, copy, copyEn, shots };
}

export async function ask(content, options = {}) {
  let res;
  const timeoutSignal = AbortSignal.timeout(100000);
  const signal = options.signal ? AbortSignal.any([timeoutSignal, options.signal]) : timeoutSignal;
  try {
    res = await fetch(base + '/chat/completions', {
      headers,
      method: 'POST',
      redirect: 'error',
      signal,
      body: JSON.stringify({ model, messages: [{ role: 'user', content }], max_tokens: 5500 }),
    });
  } catch {
    throw new Error('模型连接超时或不可用，可先手写分镜');
  }
  if (!res.ok) throw new Error('模型调用失败 HTTP ' + res.status + '，请检查模型配置');
  const answer = (await res.json()).choices?.[0]?.message?.content;
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('模型没有返回内容，请重试');
  return answer;
}
export async function draft(input) {
  const c = concept(input);
  const count = c.puff ? 4 : Math.min(12, Math.ceil(c.seconds / 4));
  const format = c.puff
    ? '泡芙V5.2是写实小比熊。爸爸0秒画外音先提问，首帧泡芙正脸+可见冲突。爸爸和泡芙轮流说话，各说两句。两秒内首个笑点，反转后硬切。一个连贯场景，动作自然克制。每段zh为短中文台词，en为意思对应的地道英语短对白，titleEn和copyEn写给YouTube Shorts。'
    : '一句一镜，直接从具体问题切入，给出可验证的解释和例子，最后用一个值得回评论的问题收尾。用中文，speaker为旁白，英文相关字段留空。';
  const reply =
    await ask(`你是竖屏短视频编导。按下面简报写原创分镜，参考笔记仅作节奏参考，不搬运，不臆测链接内容、编造数据或来源。只返回一个 JSON 对象，无代码块。
${format} 整片 ${c.seconds} 秒，正好 ${count} 段，duration 为秒数。中文台词每秒最多4个汉字，英文每秒2个词。封面标题不超过12字，文案含具体看点和相关话题，不用极限词。visual 写主体、动作、道具，不写抽象感受。camera 写景别和运镜，sound 写简短环境音，不加音乐，保持角色和场景连贯。
{"title":"","titleEn":"","copy":"","copyEn":"","shots":[{"speaker":"爸爸","duration":2,"zh":"","en":"","visual":"","camera":"","sound":""}]}
简报数据 ${JSON.stringify(c)}`);
  let doc;
  try {
    doc = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
  } catch {
    throw new Error('模型返回格式错误，请重新生成或手写');
  }
  if (!Array.isArray(doc?.shots) || !doc.shots.length) throw new Error('未返回分镜');
  if (!validShotCount(doc.shots, c.seconds)) throw Error('分镜数量与时长不符');
  normalizeDurations(doc.shots, c.seconds, 'duration');
  for (const shot of doc.shots) {
    if (c.mode === 'dub' || shot.enDuration == null) shot.enDuration = shot.duration;
  }
  if (c.mode === 'sync') normalizeDurations(doc.shots, c.seconds, 'enDuration');
  return validate({ ...doc, ...c });
}

export const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
export function write(file, data) {
  fs.writeFileSync(file + '.tmp', typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
}
export function savePlan(root, dir, input, films = path.join(root, 'films'), watermark) {
  const plan = validate(input);
  const fresh = !dir;
  if (fresh) dir = path.join(films, (plan.puff ? 'puff-' : 'short-') + randomUUID().slice(0, 12));
  const file = (f) => path.join(dir, f);
  const prev = fresh ? null : read(file('creator.json'));
  if (prev && (prev.revision !== input.revision || prev.mode !== plan.mode))
    throw new Error('稿件已变化，请重新打开');
  const status = fresh ? {} : read(file('status.json'));
  if (status.pipeline && !['remix_rejected', 'benchmark_ready'].includes(status.pipeline.state))
    throw new Error('送审后请先退回修改');
  const previous = !fresh && fs.existsSync(file('brief.json')) ? read(file('brief.json')) : {};
  const brief = normalizeBrief({
    watermark: previous.watermark ?? watermark,
    line: plan.puff ? '泡芙' : '科普',
    topic: plan.topic,
    aspect: '9:16',
    stylePack: plan.puff ? 'puff-daily' : plan.mode === 'cards' ? 'info-card' : 'doc-narration',
    audience: plan.audience,
    notes: plan.notes,
    durationSec: plan.seconds,
    platforms: plan.puff ? ['抖音', 'YouTube'] : [plan.platform],
  });
  plan.revision = randomUUID();
  if (fresh) {
    fs.mkdirSync(dir, { recursive: false });
    fs.mkdirSync(file('raw'));
    fs.copyFileSync(path.join(root, 'studio/creator/build.sh'), file('build.sh'));
  }
  const rows = plan.shots.map((s, i) => ({ id: 's' + i, text: s.zh, ...s }));
  const escape = (s) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
  write(
    file('index.html'),
    '<!doctype html><meta charset="utf-8"><title>' +
      escape(plan.title) +
      '</title><script type="module" src="/studio/creator/board.js"></script>',
  );
  write(file('brief.json'), {
    ...brief,
    production: {
      mode: plan.mode,
      voice: {
        sync: 'Flow / @Leda + @Achird',
        dub: 'MiniMax / lovely_girl + male-qn-jingying + English_FriendlyPerson',
        footage: '原片同期声',
        cards: process.platform === 'darwin' ? 'macOS / Tingting' : brief.voice,
      }[plan.mode],
      ...(plan.puff ? { reference: 'V5.2', dad: 'V3.1', languages: ['zh', 'en'] } : {}),
    },
  });
  write(file('lines.json'), { source: 'human', voice: brief.voice, rate: brief.voiceRate, lines: rows });
  const instructions = rows.map(
    (s) => '- ' + s.duration + 's 画面 ' + s.visual + '\n  ' + s.speaker + '「' + s.zh + '」 ' + s.en,
  );
  write(
    file('TREATMENT.md'),
    ['# 《' + plan.title + '》', '**一句话**：' + plan.topic, ...instructions, status.notes || ''].join(
      '\n\n',
    ),
  );
  const channel = { 抖音: 'douyin', 视频号: 'channels', 小红书: 'xhs', X: 'x' }[
    plan.puff ? '抖音' : plan.platform
  ];
  const overrides = {
    [channel]: { title: plan.title, body: plan.copy, tags: plan.copy.match(/#[^\s#]+/g) || [] },
  };
  if (plan.puff) overrides.youtube = { title: plan.titleEn, body: plan.copyEn };
  write(file('publish.json'), { title: plan.title, titleEn: plan.titleEn, platforms: overrides });
  write(
    file('status.json'),
    normalizeStatus({ ...status, stage: '分镜', owner: '视频制作', pipeline: null }, { stamp: true }),
  );
  write(file('creator.json'), plan);
  return 'films/' + path.basename(dir);
}
