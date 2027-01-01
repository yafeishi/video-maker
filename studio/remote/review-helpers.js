export const REVIEW_TAGS = ['口型不对', '画面穿帮', '字幕有误', '节奏偏慢', '声音杂音'];

export function trackLabel(track) {
  if (track === 'en') return '英文版';
  if (track === 'zh') return '中文版';
  const m = /^result(\d+)$/.exec(String(track || ''));
  if (m) return '视频 ' + (Number(m[1]) + 1);
  return '成片';
}

export function formatTimestamp(sec) {
  const t = Math.max(0, Number.isFinite(Number(sec)) ? Number(sec) : 0);
  const rounded = Math.round(t * 10) / 10;
  const mins = Math.floor(rounded / 60);
  const rem = rounded - mins * 60;
  const whole = Math.floor(rem);
  const tenth = Math.round((rem - whole) * 10);
  const s = String(whole).padStart(2, '0');
  return String(mins).padStart(2, '0') + ':' + s + (tenth ? '.' + tenth : '');
}

export function shotAtTime(shots, timeSec, lang = 'zh', cues = null) {
  const t = Math.max(0, Number.isFinite(Number(timeSec)) ? Number(timeSec) : 0);
  if (lang !== 'en' && Array.isArray(cues) && cues.length) {
    for (let k = 0; k < cues.length; k++) {
      const c = cues[k] || {};
      const start = Math.max(0, Number.isFinite(Number(c.t0)) ? Number(c.t0) : 0);
      const end = Math.max(start, Number.isFinite(Number(c.t1)) ? Number(c.t1) : start);
      if (t < end - 0.001 || k === cues.length - 1) {
        return {
          index: k,
          number: k + 1,
          label: '镜头 ' + String(k + 1).padStart(2, '0'),
          start: Math.round(start * 10) / 10,
          end: Math.round(end * 10) / 10,
        };
      }
    }
  }
  if (!Array.isArray(shots) || !shots.length) return null;
  let pos = 0;
  for (let k = 0; k < shots.length; k++) {
    const s = shots[k] || {};
    const rawDur = lang === 'en' ? (s.enDuration ?? s.duration) : s.duration;
    const dur = Math.max(0, Number.isFinite(Number(rawDur)) ? Number(rawDur) : 0);
    const start = pos;
    const end = pos + dur;
    pos = end;
    if (t < end - 0.001 || k === shots.length - 1) {
      return {
        index: k,
        number: k + 1,
        label: '镜头 ' + String(k + 1).padStart(2, '0'),
        start: Math.round(start * 10) / 10,
        end: Math.round(end * 10) / 10,
      };
    }
  }
  return null;
}

export function formatAnnotationsPrompt(annotations) {
  if (!Array.isArray(annotations) || !annotations.length) return '';
  return annotations
    .map((a, idx) => {
      const head = [
        trackLabel(a.track || a.lang),
        formatTimestamp(a.time),
        a.shotLabel || (a.shot ? '镜头 ' + String(a.shot).padStart(2, '0') : ''),
      ]
        .filter(Boolean)
        .join(' · ');
      const tags = Array.isArray(a.tags) && a.tags.length ? a.tags.join('、') : '';
      const detail = [tags, a.note].filter(Boolean).join('：');
      return idx + 1 + '. [' + head + '] ' + detail;
    })
    .join('\n');
}

const GEN_VETO_RE =
  /(泡芙|比熊|小狗|小猫|宠物|萌宠|真人|表情|情绪|特写|空镜|航拍|慢动作|推镜|拉镜|摇镜|跟拍|运镜|实拍|电影感|光影|日落|雨夜|街头|风景|动物|滚动|奔跑|转头|微笑|流泪|厨房|海边|森林|雪地|动画角色|赛博朋克)/i;
const KNOWLEDGE_PATTERNS = [
  /(教程|攻略|指南|步骤|避坑|实操|入门|手把手)/i,
  /(盘点|清单|排行榜|合集|总结|复盘|拆解|解读)/i,
  /(对比|区别|测评|横评|怎么选|哪个好)/i,
  /(科普|原理|为什么|如何|干货|方法论|技巧|公式|框架|思维导图)/i,
  /(口播|知识|观点|数据|报告|趋势|3个|三个|5个|五个|10个|十个|第一.*第二)/i,
];

export function suggestCodeRender(text) {
  const s = typeof text === 'string' ? text.trim() : '';
  if (s.length < 6) return null;
  if (GEN_VETO_RE.test(s)) return null;
  let hits = 0;
  for (const re of KNOWLEDGE_PATTERNS) {
    if (re.test(s)) hits++;
  }
  if (hits >= 1) {
    return {
      suggest: true,
      reason: '这类讲解用「知识口播」本地渲染 0 点数，可直接切换',
    };
  }
  return null;
}
