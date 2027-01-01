import { state, h, action, time, page, types, prompts, keys, fmt } from './ui.js';
import { pool, labels, isGrok, normalized, optionsFor, grokModel, price } from './parameters.js';
import { suggestCodeRender } from './review-helpers.js';

function meter() {
  const b = state.data.balance;
  const q = state.data.quota;
  return `<div class="spread"><h2>${h(b?.plan === 'PRO' ? 'Pro' : b?.plan || 'Flow')} 每日免费额度</h2><div class="flex"><small>Nano Banana 3 · 今天已用 ${q.reduce((n, x) => n + x.today, 0)} 张</small>${action('refresh', '刷新', 'small')}</div></div>
 <div class="meters">${q
   .map(
     (
       x,
     ) => `<div class="bucket ${state.mode === 'image' && x.name === pool(state.settings.image) ? 'current' : ''}"><div class="spread"><strong>${labels[x.name]}</strong><span>每日免费 <b>${x.limit ?? '—'}</b> 张</span></div>
 <div>今天已用 <b class="accent">${x.today}</b> 张${x.pending ? ' · 制作中 ' + x.pending + ' 张' : ''}</div>
 <progress value="${x.used}" max="${x.limit || 1}"></progress><small>本轮已用 ${x.used} 张 · ${x.reset ? '预计 ' + time(x.reset) + ' 重置' : '首张起算 24 小时'}</small></div>`,
   )
   .join('')}</div>
 <p class="hint">按北京时间统计已确认出图，含今日补录 ${q.reduce((n, x) => n + x.manual, 0)} 张。未登记的站外生成不计入。每日免费额度为方案上限，每档自首张起 24 小时重置。</p>
 ${['clip', 'puff'].includes(state.mode) && b ? `<small>Flow 视频余额 ${b.credits} 点 · ${state.data.balanceDirty ? '待更新' : time(b.at) + ' 同步'} · 点数重置 ${h(b.reset)}</small>` : ''}`;
}
function placeholder(i, k = 0) {
  const bytes = i.quick?.[k];
  return bytes && /^[a-zA-Z0-9+/=]+$/.test(bytes)
    ? 'style="background-image:url(data:image/webp;base64,' + bytes + ')"'
    : '';
}
function list(max) {
  const archived = page() === 'archive';
  const selected = state.data.items.filter((i) => !!i.archived === archived);
  return selected.length
    ? `<div class="projects">${selected
        .slice(0, max)
        .map(
          (i) =>
            `<a class="project" href="#${i.id}"><div class="thumb" ${placeholder(i)}>${i.completed ? '<img loading="lazy" decoding="async" alt="" src="/preview/' + i.id + '/' + (i.kind !== 'clip' && i.plan?.shots ? 'cover' : 'result0') + '/thumb.webp">' : ''}<span class="pill">${types[i.kind]} · ${h(i.status)}</span></div><h3>${h(i.title)}</h3><small>${time(i.created)} · ${h(i.params.model || '30 秒')}</small></a>`,
        )
        .join('')}</div>`
    : archived
      ? '<div class="empty">没有归档作品。</div>'
      : '<div class="empty">写下第一个想法，生成的作品会保存在这里。</div>';
}
function renderTrackHint() {
  if (state.mode !== 'clip') return '';
  const hit = suggestCodeRender(state.topic);
  if (!hit) return '';
  return (
    '<div class="track-hint"><span>' +
    h(hit.reason) +
    '</span>' +
    action('switchCards', '切到知识口播 · 0 点', 'small') +
    '</div>'
  );
}
function home() {
  if (isGrok(state.settings[state.mode]) && !state.data.grok)
    return (
      '<div class="panel stack">Grok 尚未绑定，请联系管理员。' +
      action('resetVideo', '返回默认模型') +
      '</div>'
    );
  const p = (state.settings[state.mode] = normalized(state.mode, state.settings[state.mode]));
  const opts = optionsFor(state.mode, p);
  if (opts.model && !state.data.grok) opts.model = opts.model.filter((v) => v !== grokModel);
  const grok = isGrok(p);
  const images = state.data.items.filter((i) => i.completed && i.kind === 'image');
  const q = state.data.quota.find((x) => x.name === pool(p));
  const frameOpt = images
    .flatMap((i) =>
      i.outputs.map(
        (o, k) =>
          `<option value="${i.id}:${k}" ${state.frame === i.id + ':' + k ? 'selected' : ''}>${h(i.title.slice(0, 22))} #${k + 1}</option>`,
      ),
    )
    .join('');
  const limit = state.mode === 'image' && !grok && q.limit && q.used + q.pending + p.count > q.limit;
  return `<h1>今天想做点什么？</h1>
 ${guide(0)}
 <p class="hint">${state.mode === 'image' ? '图片可用作视频首帧。选「视频」先写分镜，检查完再花积分。' : '写清主角、场景、动作和结尾。先生成分镜，检查通过后由你确认制作。'}</p>
 <div class="hero"><form class="composer" data-op="create">
 <div class="modes">${Object.keys(types)
   .map((k) => action(k, types[k], state.mode === k ? 'selected' : ''))
   .join('')}</div>
 <textarea name="topic" id="topic" aria-label="创意" maxlength="${['image', 'clip'].includes(state.mode) ? 3000 : 200}" required placeholder="${state.mode === 'image' && state.frame ? '说说想改哪里，比如换暖光、虚化背景、换个表情…' : prompts[state.mode]}">${h(state.topic)}</textarea>
  ${state.mode === 'clip' ? '<div id="track-hint">' + renderTrackHint() + '</div>' : ''}
  ${state.mode === 'image' && state.frame ? '<div class="chip">已挂参考图 · 只改你提到的地方，其余保持原图' + action('unframe', '移除参考图', 'quiet small') + '</div>' : ''}
  ${state.mode === 'puff' && state.opsSeed ? '<div class="chip">' + h(state.opsSeed.label) + action('unseed', '移除参考', 'quiet small') + '</div>' : ''}
 <div class="flex">${action('sample', '＋ 试用示例', 'quiet example')}</div>
 ${state.mode !== 'image' ? '<details class="ref-notes"' + (state.refNotes ? ' open' : '') + '><summary>粘贴参考笔记/素材（可选）</summary><textarea id="refNotes" name="refNotes" maxlength="1500" placeholder="可粘贴墨问笔记、公众号摘录或运营素材，系统会自动提炼要点写原创分镜…">' + h(state.refNotes) + '</textarea></details>' : ''}
 <div class="params">${Object.entries(opts)
   .map(
     ([key, values]) =>
       `<label class="field">${keys[key]}<select data-key="${key}">${values.map((v) => `<option ${v === p[key] ? 'selected' : ''} value="${v}">${fmt(key, v)}</option>`).join('')}</select></label>`,
   )
   .join('')}
 ${
   state.mode !== 'cards'
     ? `<label class="field frame">${p.source === '帧' ? '首帧' : '参考图'}<select id="frame"><option value="">${state.mode === 'puff' ? '泡芙定妆照' : '不添加'}</option>${state.mode !== 'puff' ? '<option value="puff" ' + (state.frame === 'puff' ? 'selected' : '') + '>泡芙定妆照</option>' : ''}${frameOpt}${state.upload ? '<option selected value="upload">本机图片</option>' : ''}</select></label>
 <label class="btn small upload">上传图片<input type="file" accept="image/png,image/jpeg,image/webp" id="upload"></label>
 ${state.mode === 'puff' ? '<label class="field frame">声音<select id="voice"><option value="sync">' + (grok ? 'Grok' : 'Flow') + ' 同期声</option><option value="dub" ' + (state.voice === 'dub' ? 'selected' : '') + '>固定声线配音</option></select></label>' : ''}`
     : '<small>自动撰写分镜 · 30 秒竖屏 · 中文配音和字幕</small>'
 }</div>
 ${grok ? '<p class="hint">使用 Grok 网页订阅。可添加参考图，构图由模型决定。提交前核对订阅，额度不足即停止。</p>' : ''}
 <div class="bottom"><small>${grok && state.mode === 'image' ? 'Grok 生图 · 不占 Flow 免费张数' : grok ? '确认后提交 Grok ' + (state.mode === 'puff' && state.voice === 'sync' ? 2 : 1) + ' 次 · 不扣 Flow 点数' + (state.mode === 'puff' && state.voice === 'dub' ? ' · 另计配音' : '') : state.mode === 'image' ? (limit ? '本轮额度不足' : '今日已用 ' + q.today + ' 张 · 每日免费 ' + (q.limit ?? '—') + ' 张') : state.mode === 'clip' ? '分镜 0 点 · 确认制作后最多 ' + price(p) + ' 点' : state.mode === 'puff' ? '中英各 1 条 · ' + (state.voice === 'dub' ? '另计配音 · ' : '') + '预计 ' + (state.voice === 'dub' ? 1 : 2) * price(p) + ' 点' : '先审稿，再合成'}</small>
 <button class="primary" ${limit ? 'disabled' : ''}>${state.mode === 'image' ? '生成 ' + p.count + ' 张图' : '生成分镜脚本 · 0 点'} ↗</button></div></form>
 <aside class="spotlight"><img src="/sample.jpg" alt="白瓷比熊与绿色场记板"><span class="pill">Flow · 实拍风格</span><div><h2>让画面动起来</h2><small>完成图片后，选择「用作首帧」继续拍。</small></div></aside></div>
 <section class="panel" id="meter">${meter()}</section><div class="spread section"><h2>最近作品</h2><a class="sub" href="#library">查看全部 →</a></div><div id="recent">${list(3)}</div>`;
}
function guide(step = 0) {
  const names = ['写创意', '审分镜', '生成前检查', '生成视频', '审片发布'];
  return `<nav class="flowline" aria-label="视频创作流程">${names.map((label, i) => `<span class="${i < step ? 'past' : i === step ? 'now' : ''}" ${i === step ? 'aria-current="step"' : ''}><b>${i < step ? '✓' : i + 1}</b>${label}</span>`).join('')}</nav>`;
}

export { placeholder, guide, renderTrackHint, meter, list, home };
