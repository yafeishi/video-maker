import { h, state, action, check, field, types, time, line } from './ui.js';
import { trackLabel, formatTimestamp, REVIEW_TAGS } from './review-helpers.js';
import { placeholder, guide } from './home.js';
import { isGrok } from './parameters.js';
import { checkStory, editor } from './editor.js';

function publicLink(url, label) {
  return url
    ? '<a class="profile-url" target="_blank" rel="noopener noreferrer" href="' +
        h(url) +
        '">' +
        h(label) +
        ' ↗<br>' +
        h(url) +
        '</a>'
    : '';
}
function accountLinks(g) {
  return ['dy', 'yt']
    .map((k) =>
      g[k] ? publicLink(g.bindings[k].home, (k === 'dy' ? '抖音' : 'YouTube') + ' · ' + g[k]) : '',
    )
    .join('');
}
function publication(i) {
  const targets = state.data.groups
    .flatMap((g) =>
      ['dy', 'yt']
        .filter(
          (k) =>
            g[k] &&
            g.bindings[k].home &&
            !i.posts.some(
              (t) => !t.retryable && t.platform === k && t.destination === g.bindings[k].destination,
            ),
        )
        .map(
          (k) =>
            `<option data-home="${h(g.bindings[k].home)}" data-binding="${g.bindings[k].version}" data-name="${h(g[k])}" value="${g.id}:${k}">${h(g.label)} · ${k === 'dy' ? '抖音' : 'YouTube'} · ${h(g[k])}${k === 'yt' && i.plan.puff ? '（英文）' : ''}</option>`,
        ),
    )
    .join('');
  return `<div class="panel stack"><h2>发布作品</h2>
 ${i.posts.map((t) => `<div class="post-record"><strong>${h(t.account)} · ${h(t.receipt ? '回执 ' + t.receipt : t.step)}</strong>${publicLink(t.work, '查看作品')}${publicLink(t.home, '账号主页')}</div>`).join('')}
 ${
   targets
     ? `<form data-op="publish" class="stack"><label class="field">发布账号<select name="target" required><option value="">请选择账号</option>${targets}</select></label>
 <div id="preview"></div><small>将公开发布并声明 AI 生成。</small><button class="primary">核对并发布</button></form>`
     : '<small>暂无其他可用账号。</small>'
 }</div>`;
}
function reviewNotesBody(i) {
  const annotations = Array.isArray(i.annotations) ? i.annotations : [];
  return (
    (annotations.length
      ? `<div class="stack note-list">${annotations.map((a) => `<div class="note-row"><button type="button" class="note-badge" data-act="seekNote" data-track="${h(a.track || a.lang)}" data-time="${a.time}">[${h(trackLabel(a.track || a.lang))} · ${h(formatTimestamp(a.time))}${a.shotLabel ? ' · ' + h(a.shotLabel) : ''}]</button><span class="note-body">${h((a.tags || []).join(' / '))}${a.tags?.length && a.note ? ' · ' : ''}${h(a.note || '')}</span>${action('delNote', '×', 'quiet small', 'data-note-id="' + h(a.id) + '" aria-label="删除标注"')}</div>`).join('')}</div>`
      : '<small class="hint">暂无标注。播放时点「标注当前时间点」或按 M 键记录问题。</small>') +
    (i.plan?.shots
      ? `<form class="spread review-revise" data-op="reviseFromReview">${annotations.length ? check('aiRevise', '由 AI 导演先按标注改一版', 'yes', true) : '<small>新建草稿不会影响原成品与发布记录</small>'}<button class="${annotations.length ? 'primary' : ''}">${annotations.length ? '按标注新建修改版' : '新建修改版草稿'}</button></form>`
      : '')
  );
}
function review(i) {
  const langs = i.plan?.puff ? ['zh', 'en'] : ['zh'];
  const clip = i.kind === 'clip';
  const players = clip ? i.outputs.map((_, n) => 'result' + n) : langs;
  const annotations = Array.isArray(i.annotations) ? i.annotations : [];
  return `<div class="stack panel review-panel">
 <div class="spread"><h2>${i.state === 'approved' ? '已确认成片' : '审片'}</h2>${action('toggleExpand', state.reviewExpanded ? '退出放大 (Esc)' : '放大审片 (F)', 'small quiet')}</div>
 <form class="stack" data-op="approve">
 ${players
   .map(
     (
       v,
       k,
     ) => `<video playsinline preload="metadata" controls data-player="${v}" data-lang="${v === 'en' ? 'en' : 'zh'}" src="/media/${i.id}/${v}"></video><div class="spread"><div class="row">${action('downloadMedia', '下载' + trackLabel(v), 'small', 'data-asset="' + v + '"')}${action('markTime', '标注当前时间点 (M)', 'small quiet', 'data-player="' + v + '" data-lang="' + (v === 'en' ? 'en' : 'zh') + '"')}</div>
 ${i.state === 'approved' ? (clip && i.pick === k ? '已选' : '') : clip ? `<label class="row"><input type="radio" name="pick" value="${k}" ${k ? '' : 'checked'}>选这一条</label>` : check('heard', (k ? '英文' : '中文') + '已回听，声音、口型与字幕无误', v)}</div>`,
   )
   .join('')}
 ${i.state === 'approved' ? '' : (clip ? field('标题', 'title', i.plan?.title || '', false, 'maxlength="30" required') + field('发布文案', 'copy', i.plan?.copy || '', true, 'required') + check('heard', '已检查画面和声音', 'zh') : '') + '<button class="primary">确认成片，选择发布账号</button>'}</form>
 <section class="stack divider review-notes">
  <div class="spread"><strong id="note-count">审片标注（${annotations.length}）</strong><small>按 F 放大审片 · 按 M 暂停并标注当前时间点</small></div>
  <form id="note-composer" class="stack note-composer" data-op="annotate" hidden>
   <div class="spread"><strong id="note-badge" class="accent"></strong>${action('cancelNote', '取消', 'small quiet')}</div>
   <input type="hidden" name="time" value="0">
   <input type="hidden" name="track" value="${players[0] || 'zh'}">
   <div class="note-tags">${REVIEW_TAGS.map((t) => action('toggleTag', t, 'guide-chip', 'data-tag="' + h(t) + '"')).join('')}</div>
   <div class="director-form"><input name="note" maxlength="200" placeholder="补充说明（可选），例如：泡芙张嘴慢了半拍"><button class="primary">保存标注</button></div>
  </form>
  <div id="review-notes-body" class="stack">${reviewNotesBody(i)}</div>
 </section></div>`;
}
function recoveryPanel(i) {
  const r = i.recovery;
  if (!r) return '';
  const names = (langs) => langs.map((x) => (x === 'en' ? '英文' : '中文')).join('、');
  const voice = i.plan.mode === 'dub' ? '沿用已有配音，缺少的录音另计配音用量。' : '';
  return `<form class="panel stack" data-op="resume"><h2>继续制作</h2>
  ${r.reuse.length ? '<div>沿用原片 · ' + names(r.reuse) + '</div>' : ''}
  ${r.fetch.length ? '<div>仅取回原片 · ' + names(r.fetch) + ' · 0 点</div>' : ''}
  ${r.create.length ? '<div>尚需生成 · ' + names(r.create) + '</div>' : ''}
  <small>沿用已确认的分镜及首帧。${voice}</small>
  ${
    r.blocked.length
      ? '<p class="warn">' + names(r.blocked) + '提交结果待核对。请管理员先检查原项目，避免重复扣费。</p>'
      : '<button class="primary">' +
        (r.grokRuns
          ? '仅补生成 ' + names(r.create) + ' · Grok ' + r.grokRuns + ' 次'
          : r.credits
            ? '仅补生成 ' + names(r.create) + ' · 最多 ' + r.credits + ' 点'
            : r.fetch.length
              ? '取回并重新合成 · 0 点'
              : '重新合成 · 0 点') +
        '</button>'
  }
  </form>`;
}
function detail(i) {
  const image = i.kind === 'image';
  const media =
    image && i.completed
      ? i.outputs
          .map(
            (o, k) =>
              `<div class="panel stack"><img class="cover" ${placeholder(i, k)} width="${o.width}" height="${o.height}" decoding="async" loading="${k ? 'lazy' : 'eager'}" fetchpriority="${k ? 'low' : 'high'}" src="/preview/${i.id}/result${k}/view.webp" data-original="/media/${i.id}/result${k}"  alt="生成图片 ${k + 1}"><div class="spread">${action('downloadMedia', '下载原图 · ' + o.width + ' × ' + o.height, '', 'data-asset="result' + k + '"')}<div class="row">${action('adjust', '调整图片', '', 'data-index="' + k + '"')}${action('reuse', isGrok(state.settings.clip) ? '用作视频参考图' : '用作首帧', 'primary', 'data-index="' + k + '"')}</div></div></div>`,
          )
          .join('')
      : '';
  return `<a class="sub" href="#library">← 作品库</a>${i.parent ? '<a class="btn small" href="#' + i.parent + '">' + (image ? '返回分镜' : '查看原作品') + '</a>' : ''}${image ? '' : guide(i.completed ? 4 : i.state === 'draft' ? (i.review ? 2 : 1) : 3)}<section class="stage${state.reviewExpanded && !image && i.completed ? ' review-expanded' : ''}"><div class="stack">
 <h1>${h(i.title)}</h1>
 ${i.recoverable && !i.pending ? '<form class="panel stack" data-op="restore"><p>已生成，下载尚未完成。可从原项目取回，不会重复扣费。</p><button class="primary">取回原文件</button></form>' : i.error ? '<p class="warn">' + h(i.error) + '</p>' : ''}
 ${recoveryPanel(i)}
 ${i.pending ? '<div class="panel stack"><div class="running">' + h(i.status) + '</div><small>可离开页面，稍后在作品库查看进度。</small></div>' : i.state === 'draft' ? (i.review ? checkStory(i) : editor(i)) : image ? media : i.completed ? review(i) : ''}</div>
 <aside class="stack side"><section class="stack panel"><h2>${types[i.kind]} · ${h(i.status)}</h2>
 <small>${time(i.created)}</small><p>${h(line(i.params))}</p>
 ${image && i.flowPrompt && i.flowPrompt !== i.title ? '<details class="divider prompt-detail"><summary>查看实际送出提示词</summary><p class="prompt-text">' + h(i.flowPrompt) + '</p></details>' : ''}
 ${(i.receipts || []).map((r) => `<div class="divider"><div class="accent">${isGrok(r.actual) ? (image ? 'Grok · ' + r.generated + ' 张' : 'Grok 网页 · 1 条') : 'Flow · ' + r.cost + ' 点'} ${h(r.lang)}</div><small>${h(line(r.actual))}</small></div>`).join('')}
 ${!image && isGrok(i.params) && i.outputs?.length ? '<small>原片尺寸 ' + i.outputs[0].width + ' × ' + i.outputs[0].height + '</small>' : ''}
 ${i.hasFrame ? '<img class="mini" alt="参考图" src="/preview/' + i.id + '/image/mini.webp">' : ''}
 ${i.completed && i.kind !== 'clip' && i.plan?.shots ? action('downloadMedia', '下载封面', '', 'data-asset="cover"') : ''}
 ${i.plan?.shots ? action('exportStory', '下载分镜脚本', 'small') : ''}
 ${!i.pending ? action('archive', i.archived ? '移回作品库' : '归档作品', 'quiet small') : ''}
 ${!i.pending ? (i.plan?.shots ? '<form data-op="revise"><button>复制分镜再修改</button></form>' : '') + action('again', '沿用设置新建') : ''}</section>
 ${i.state === 'approved' && !i.pending ? publication(i) : ''}</aside></section>`;
}

export { accountLinks, publicLink, reviewNotesBody, detail };
