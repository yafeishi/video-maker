import { normalizeDurations, validShotCount } from '../creator/timing.mjs';
import { ask, validate } from '../creator/plan.mjs';
import { price, isGrok } from './parameters.js';
import { continuityChecks } from './preflight.mjs';
import { IMAGE_ENHANCE_OUTLINE, VIDEO_ENHANCE_OUTLINE } from './prompt-guide.js';
import { formatAnnotationsPrompt } from './review-helpers.js';

function clean(s, length, required = false) {
  if (typeof s !== 'string' || s.trim().length > length || (required && !s.trim()))
    throw Error('UI 请检查分镜必填项及字数');
  return s.trim();
}
const PUFF_LOCK = '写实白色小比熊泡芙，保持参考图身份，双眼自然睁开。';
const NO_TEXT_LOCK = '不加字幕、文字或水印。';
const BAD_REPLY = /^(抱歉|对不起|好的|以下|提示词[:：]|作为AI|无法|不能|请提供)/;

export async function enhanceImagePrompt(rawPrompt, opts = {}) {
  const raw = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';
  if (!raw || process.env.STUDIO_DISABLE_PROMPT_ENHANCE === '1') return raw;
  const {
    hasRef = false,
    puff = false,
    isFirstFrame = false,
    ratio = '9:16',
    askFn = ask,
    timeoutMs = 15000,
  } = opts;
  const longPrompt = raw.length > 350;
  const lengthHint = longPrompt
    ? '用户原文已经较详细，请完整保留原文的所有关键细节，仅自然补全缺失的视觉维度，不要压缩删减。'
    : '只输出最终的一段简体中文生图提示词（' +
      (hasRef || puff ? '60–240' : '80–260') +
      '字），不要解释、不要引号、不要列表。';
  const instruction =
    hasRef || puff
      ? [
          '你是资深图像编辑提示词专家。用户提供了' +
            (puff ? '泡芙（写实白色小比熊）定妆照参考图' : '一张已有参考图') +
            '，并给出简短指令。',
          '请在严格保留参考图主体身份、外观特征以及用户未提及的所有构图、服装/毛发、姿态、光线与环境不变的前提下，仅把用户要求修改或新增的部分，按以下视觉维度展开写清：' +
            IMAGE_ENHANCE_OUTLINE +
            '。',
          '画幅 ' + ratio + '。绝不覆盖用户原意，不添加夸张特效，不加字幕、文字或水印。' + lengthHint,
          '用户指令：' + JSON.stringify(raw),
        ].join('\n')
      : [
          '你是资深生图提示词专家。请按以下四维提示词体系，把用户的一句话创意无感补全成更稳定出片的生图提示词：' +
            IMAGE_ENHANCE_OUTLINE +
            '。',
          '规则：1. 先判断主体类型（人物/生物/物品）与画面语境，只补全用户没写但最影响出片稳定性的关键维度（时间氛围、主体细节与姿态、场景环境、光源与色调、景别/角度/构图、焦段与景深）。2. 严格保留用户已写的全部要求，绝不篡改或冲突。3. 保持自然克制，不乱加夸张特效；不加字幕、文字或水印。4. 画幅 ' +
            ratio +
            '。',
          lengthHint,
          '用户创意：' + JSON.stringify(raw),
        ].join('\n');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const reply = await Promise.race([
      Promise.resolve().then(() => askFn(instruction, { signal: controller.signal })),
      new Promise((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
      }),
    ]);
    if (typeof reply !== 'string') return raw;
    const cleaned = reply
      .replace(/^```[a-zA-Z]*\s*/, '')
      .replace(/```\s*$/, '')
      .replace(/^[「“"']+|[」”"']+$/g, '')
      .replace(/\s*\n+\s*/g, ' ')
      .trim();
    if (!cleaned || cleaned.length < 4 || cleaned.length > 3500 || BAD_REPLY.test(cleaned)) return raw;
    if (longPrompt && cleaned.length < raw.length * 0.6) return raw;
    let finalPrompt = cleaned;
    if (puff && (!finalPrompt.includes('泡芙') || !finalPrompt.includes('参考图'))) {
      finalPrompt = PUFF_LOCK + finalPrompt;
    }
    if (isFirstFrame && !finalPrompt.includes('首帧')) {
      finalPrompt = ratio + ' 单幅视频首帧，' + finalPrompt;
    }
    if ((puff || isFirstFrame) && !finalPrompt.includes('水印')) {
      finalPrompt = finalPrompt.replace(/[。.]*$/, '。') + NO_TEXT_LOCK;
    }
    return finalPrompt;
  } catch {
    return raw;
  } finally {
    clearTimeout(timer);
  }
}
export function validateStory(plan) {
  if (plan.mode !== 'clip') return validate(plan);
  if (!validShotCount(plan.shots, plan.seconds)) throw Error('UI 需要 2–16 个镜头');
  const shots = plan.shots.map((s) => {
    const duration = s.duration;
    if (
      !Number.isFinite(duration) ||
      duration < 0.5 ||
      duration > plan.seconds ||
      Math.abs(duration * 10 - Math.round(duration * 10)) > 0.001
    )
      throw Error('UI 每镜至少 0.5 秒，保留一位小数');
    return {
      duration,
      visual: clean(s.visual, 300, true),
      camera: clean(s.camera || '', 80),
      sound: clean(s.sound || '', 100),
      speaker: clean(s.speaker || '', 24),
      zh: clean(s.zh || '', 120),
    };
  });
  if (Math.abs(shots.reduce((a, s) => a + s.duration, 0) - plan.seconds) > 0.001)
    throw Error('UI 镜头总时长应为 ' + plan.seconds + ' 秒');
  return {
    mode: 'clip',
    topic: plan.topic,
    seconds: plan.seconds,
    title: clean(plan.title, 30, true),
    copy: clean(plan.copy, 700, true),
    shots,
  };
}
export async function draftClip(topic, params, notes = '') {
  const { seconds, ratio } = params;
  const n = Math.max(2, Math.ceil(seconds / 3));
  const trimmedNotes = typeof notes === 'string' ? notes.trim().slice(0, 1500) : '';
  const notesPart = trimmedNotes
    ? '\n参考笔记/素材（仅提炼核心观点与节奏结构，保持原创，不搬运原文、不编造未提及的数据或来源）：' +
      JSON.stringify(trimmedNotes)
    : '';
  const reply =
    await ask(`你是短视频分镜导演。将用户创意拆成一条 ${seconds} 秒、画幅 ${ratio} 的原创视频，正好 ${n} 镜。主体外观、空间关系、色温光源与动作衔接保持连贯。首镜呈现吸引力，末镜给出明确结果。严格保留用户的画面和声音要求。没有指定对话则不添加台词或旁白。用简体中文写画面和调度，原台词保留原语言。画面维度参考：${IMAGE_ENHANCE_OUTLINE}。动态维度参考：${VIDEO_ENHANCE_OUTLINE}。camera 写景别、拍摄角度与克制运镜（可含焦段/景深），visual 写可见主体细节、场景、时间光线与连续动作起止，sound 写环境声和音效，zh 只写实际说出的短句。不要配乐。只返回 JSON。
{"title":"30字以内","copy":"发布文案","shots":[{"duration":2,"visual":"","camera":"","sound":"","speaker":"","zh":""}]}
用户创意 ${JSON.stringify(topic)}${notesPart}`);
  let d;
  try {
    d = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
  } catch {
    throw Error('UI 分镜格式不完整，请重新生成');
  }
  if (!validShotCount(d?.shots, seconds)) throw Error('UI 分镜数量与时长不符，请重试');
  normalizeDurations(d.shots, seconds, 'duration');
  return validateStory({ ...d, mode: 'clip', topic, seconds });
}

export async function reviseStoryPlan(plan, opts = {}) {
  if (!plan || !Array.isArray(plan.shots) || !plan.shots.length) throw Error('UI 当前分镜不可修改');
  if (process.env.STUDIO_DISABLE_AI_REVISE === '1' && !opts.askFn) throw Error('UI AI 导演微调暂不可用');
  const { instruction = '', annotations = [], askFn = ask, timeoutMs = 35000 } = opts;
  const cleanInst = typeof instruction === 'string' ? instruction.trim() : '';
  const notesText = formatAnnotationsPrompt(annotations);
  if (!cleanInst && !notesText) throw Error('UI 请填写修改意见');
  const maxShots = Math.min(16, Math.floor(plan.seconds * 2));
  const modeRules = plan.puff
    ? [
        '硬规则（泡芙双语）：',
        '1. 第 1 镜必须由“爸爸”开场先开口（shots[0].speaker === "爸爸"），整条片子必须包含至少 1 镜“泡芙”本人开口。speaker 只能是 "爸爸" 或 "泡芙"。',
        '2. 每镜必须同时有中文台词 zh（不超过 64 字，含中文）和纯英文台词 en（不超过 120 字，不含中文）；保留 titleEn（不超过 90 字）与 copyEn（不超过 700 字）。',
        '3. 镜头数 2–' +
          maxShots +
          ' 镜，每镜 duration 和 enDuration 至少 0.5 秒，中文总时长与英文总时长均严格等于 ' +
          plan.seconds +
          ' 秒。',
        '4. 保持泡芙（写实白色小比熊）形象、场景连贯、动作自然克制，不加字幕/水印/配乐。',
      ].join('\n')
    : plan.mode === 'cards'
      ? [
          '硬规则（知识口播）：',
          '1. speaker 固定为 "旁白"，英文相关字段留空，title 不超过 50 字，copy 不超过 700 字，每镜 zh 不超过 64 字。',
          '2. 镜头数 2–' +
            maxShots +
            ' 镜，每镜 duration 至少 0.5 秒，总时长严格等于 ' +
            plan.seconds +
            ' 秒。',
        ].join('\n')
      : [
          '硬规则（通用视频）：',
          '1. title 不超过 30 字，copy 不超过 700 字，每镜 visual 不超过 300 字，camera 不超过 80 字，sound 不超过 100 字，zh 不超过 120 字。',
          '2. 镜头数 2–' +
            maxShots +
            ' 镜，每镜 duration 至少 0.5 秒，总时长严格等于 ' +
            plan.seconds +
            ' 秒。没有要求对话时不要强行添加台词。',
        ].join('\n');
  const currentPayload = {
    mode: plan.mode,
    seconds: plan.seconds,
    puff: !!plan.puff,
    title: plan.title,
    ...(plan.puff ? { titleEn: plan.titleEn, copyEn: plan.copyEn } : {}),
    copy: plan.copy,
    shots: plan.shots,
  };
  const promptText = [
    '你是资深短视频分镜导演。请根据用户的修改指令和/或审片标注，对现有分镜进行精准微调。',
    '原则：只修改用户指出或标注提到的问题，尽量保留其余已满意镜头的结构、连贯性与原意。',
    '画面维度参考：' + IMAGE_ENHANCE_OUTLINE + '。动态维度参考：' + VIDEO_ENHANCE_OUTLINE + '。',
    modeRules,
    notesText ? '审片标注清单：\n' + notesText : '',
    cleanInst ? '用户修改指令：' + JSON.stringify(cleanInst) : '',
    '当前分镜 JSON：' + JSON.stringify(currentPayload),
    '只返回一个完整 JSON 对象，包含 title、copy' +
      (plan.puff ? '、titleEn、copyEn' : '') +
      ' 和 shots 数组，不要代码块，不要额外解释。',
  ]
    .filter(Boolean)
    .join('\n\n');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let reply;
  try {
    reply = await Promise.race([
      Promise.resolve().then(() => askFn(promptText, { signal: controller.signal })),
      new Promise((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
      }),
    ]);
  } catch {
    throw Error('UI AI 导演响应超时或暂不可用，请稍后重试');
  } finally {
    clearTimeout(timer);
  }
  if (typeof reply !== 'string' || !reply.trim() || BAD_REPLY.test(reply.trim())) {
    throw Error('UI AI 导演返回格式不完整，请重试');
  }
  let d;
  try {
    const start = reply.indexOf('{'),
      end = reply.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('no json');
    d = JSON.parse(reply.slice(start, end + 1));
  } catch {
    throw Error('UI AI 导演返回格式不完整，请重试');
  }
  if (!Array.isArray(d?.shots) || d.shots.length < 2 || d.shots.length > maxShots) {
    throw Error('UI 修改后的分镜数量与时长不符，请重试');
  }
  const shots = d.shots.map((s) => ({ ...s }));
  normalizeDurations(shots, plan.seconds, 'duration');
  if (plan.puff) {
    const hasEnDur = plan.mode !== 'dub' && shots.some((s) => Number(s.enDuration) > 0);
    if (!hasEnDur) {
      shots.forEach((s) => {
        s.enDuration = s.duration;
      });
    } else {
      shots.forEach((s) => {
        if (!(Number(s.enDuration) > 0)) s.enDuration = s.duration;
      });
      normalizeDurations(shots, plan.seconds, 'enDuration');
    }
  }
  const merged = {
    ...plan,
    title: typeof d.title === 'string' && d.title.trim() ? d.title : plan.title,
    copy: typeof d.copy === 'string' && d.copy.trim() ? d.copy : plan.copy,
    ...(plan.puff
      ? {
          titleEn: typeof d.titleEn === 'string' && d.titleEn.trim() ? d.titleEn : plan.titleEn,
          copyEn: typeof d.copyEn === 'string' && d.copyEn.trim() ? d.copyEn : plan.copyEn,
        }
      : {}),
    shots,
  };
  return validateStory(merged);
}

export function quote(item) {
  const { kind, params, plan } = item;
  const runs = kind === 'cards' ? 0 : plan.mode === 'sync' ? 2 : 1;
  return {
    runs,
    count: runs * (params.count || 1),
    credits: runs * price(params),
    ...(isGrok(params) ? { grokRuns: runs } : {}),
  };
}
export function prompt(plan, lang = 'zh', params = {}) {
  const puff = plan.puff;
  let pos = 0;
  const shots = plan.shots.map((s, index) => {
    const start = pos;
    pos += lang === 'en' ? s.enDuration : s.duration;
    const person = puff
      ? s.speaker === '爸爸'
        ? isGrok(params)
          ? 'Dad, off camera'
          : 'Dad, off camera, @Achird'
        : isGrok(params)
          ? 'Puff the Bichon'
          : 'Puff the Bichon, @Leda'
      : s.speaker;
    const line = s[lang] ? (person || 'Voice') + ' says “' + s[lang] + '”' : 'No speech.';
    return [
      'Shot ' + (index + 1) + ' · ' + start.toFixed(1) + '–' + pos.toFixed(1) + 's',
      s.camera,
      s.visual,
      s.sound,
      line,
    ]
      .filter(Boolean)
      .join(' | ');
  });
  return [
    ...(isGrok(params)
      ? [
          'Generate exactly one video from this storyboard. Do not search, use connectors, post or send anything. Return the video only.',
        ]
      : []),
    puff
      ? 'Preserve the petite female white Bichon from the reference. Natural open eyes, soft brushed ears. Only Dad and Puff. Subtle believable speech movements. Speak only ' +
        (lang === 'en' ? 'English.' : 'Mandarin Chinese.')
      : 'Follow this storyboard in order. Keep characters, objects, lighting and movement consistent.',
    (params.ratio || '9:16') + ', ' + plan.seconds + ' seconds. No music, watermark or added captions.',
    ...shots,
  ].join('\n');
}
export function reviewStory(item) {
  const { plan, params } = item;
  const prompts =
    plan.mode === 'cards'
      ? []
      : (plan.mode === 'sync' ? ['zh', 'en'] : ['zh']).map((lang) => prompt(plan, lang, params));
  const warnings = continuityChecks(item);
  plan.shots.forEach((s, k) => {
    if (s.zh?.replace(/[\s，。？！、,?!.]/g, '').length > s.duration * 5)
      warnings.push('第 ' + (k + 1) + ' 镜台词较密，建议缩短或延长镜头');
    if (s.en?.split(/\s+/).length > s.enDuration * 2.8) warnings.push('第 ' + (k + 1) + ' 镜英文可能说不完');
  });
  if (item.kind === 'clip' && !item.hasFrame && !item.character && !item.testId)
    warnings.push('当前未选参考图，主体外观将由模型决定');
  if (params.count > 1) warnings.push('已选 ' + params.count + ' 条候选，会按每条视频计费');
  return { ...quote(item), prompts, warnings };
}
export function framePrompt(item) {
  const shot = item.plan.shots[0];
  return [
    item.plan.puff ? '写实白色小比熊泡芙，保持参考图身份，双眼自然睁开。' : '',
    item.params.ratio + ' 单幅视频首帧，呈现动作起始瞬间。',
    shot.camera,
    shot.visual,
    '不加字幕、文字或水印。',
  ]
    .filter(Boolean)
    .join('\n');
}
