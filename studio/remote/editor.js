import { field, action, h, item, toast, state, line, check, $ } from './ui.js';
import { shotGuide, autosave, loadEdits } from './editor-tools.js';
import { trackLabel, formatTimestamp } from './review-helpers.js';
import { isGrok } from './parameters.js';

function shotFields(plan, shots) {
  return shots
    .map((s, k) => {
      const name = String(k + 1).padStart(2, '0'),
        clip = plan.mode === 'clip',
        card = plan.mode === 'cards';
      const timeField = (key, value, label) =>
        field(label, key + k, value, false, 'type="number" step="0.1" min="0.5" max="20" required');
      return `<section class="shot" data-shot="${k}">
 <div class="spread"><strong class="accent">镜头 ${name}　<span class="range"></span></strong>
 <div class="row">${k ? action('up', '上移', 'small') : ''}${k < shots.length - 1 ? action('down', '下移', 'small') : ''}${shots.length > 2 ? action('drop', '删除', 'quiet small') : ''}</div></div>
 <div class="timings">
 ${timeField('duration', s.duration, plan.mode === 'dub' ? '中英共用秒数' : plan.puff ? '中文秒数' : '时长（秒）')}
 ${plan.puff ? (plan.mode === 'dub' ? '' : timeField('enDuration', s.enDuration ?? s.duration, '英文秒数')) + '<label class="field">说话人<select name="speaker' + k + '"><option>爸爸</option><option ' + (s.speaker === '泡芙' ? 'selected' : '') + '>泡芙</option></select></label>' : clip ? field('说话人（可选）', 'speaker' + k, s.speaker, false, 'maxlength="24"') : ''}
 </div>
 ${field(card ? '画面备注（供编排参考）' : '画面与动作', 'visual' + k, s.visual, true, 'maxlength="300" required')}
 ${card ? '' : '<div class="fields">' + field('景别与运镜', 'camera' + k, s.camera, false, 'maxlength="80" placeholder="例如，近景缓慢推进"') + field('声音与环境', 'sound' + k, s.sound, false, 'maxlength="100" placeholder="例如，雨声渐弱"') + '</div>'}
 ${card ? '' : shotGuide(h)}
 ${field(clip ? '台词（留空表示无对白）' : card ? '旁白与字幕' : '中文台词', 'zh' + k, s.zh, false, clip ? 'maxlength="120"' : 'maxlength="64" required')}
 ${plan.puff ? field('英文台词', 'en' + k, s.en, false, 'maxlength="120" required') : ''}
 </section>`;
    })
    .join('');
}
function readShots(f) {
  const d = new FormData(f);
  return Array.from(f.querySelectorAll('[data-shot]'), (_, k) => {
    const val = (key) => String(d.get(key + k) ?? '').trim();
    return {
      duration: Number(val('duration')),
      enDuration: Number(val('enDuration') || val('duration')),
      speaker: val('speaker'),
      visual: val('visual'),
      camera: val('camera'),
      sound: val('sound'),
      zh: val('zh'),
      en: val('en'),
    };
  });
}
function track(f) {
  const shots = readShots(f),
    p = item().plan;
  let zh = 0,
    en = 0;
  f.querySelectorAll('.range').forEach((label, k) => {
    const a = zh,
      b = en;
    zh += shots[k].duration;
    en += shots[k].enDuration;
    label.textContent =
      a.toFixed(1) +
      '–' +
      zh.toFixed(1) +
      's' +
      (p.puff ? ' · 英 ' + b.toFixed(1) + '–' + en.toFixed(1) + 's' : '');
  });
  const meter = f.querySelector('#timing');
  meter.textContent =
    shots.length +
    ' 镜 · ' +
    zh.toFixed(1) +
    ' / ' +
    p.seconds +
    ' 秒' +
    (p.puff ? ' · 英文 ' + en.toFixed(1) + ' / ' + p.seconds + ' 秒' : '');
  const invalid = Math.abs(zh - p.seconds) > 0.001 || (p.puff && Math.abs(en - p.seconds) > 0.001);
  meter.className = invalid ? 'warn' : 'accent';
  if (invalid) meter.textContent += ' · 请调整时长';
}
function modifyShots(b, a) {
  const f = b.closest('form'),
    p = item().plan,
    shots = readShots(f);
  const k = Number(b.closest('[data-shot]')?.dataset.shot);
  if (a === 'up' || a === 'down') {
    const n = k + (a === 'up' ? -1 : 1);
    [shots[k], shots[n]] = [shots[n], shots[k]];
  } else if (a === 'drop') {
    if (shots.length <= 2 || !confirm('移除这一个镜头？')) return;
    shots.splice(k, 1);
  } else if (a === 'add') {
    if (shots.length >= Math.min(16, p.seconds * 2)) return toast('镜头数已达此时长上限');
    shots.push({ duration: 1, enDuration: 1, speaker: p.puff ? '泡芙' : '' });
  }
  if (['drop', 'add', 'average'].includes(a)) {
    let cursor = 0;
    shots.forEach((s, i) => {
      const end = Math.round((p.seconds * 10 * (i + 1)) / shots.length);
      s.duration = s.enDuration = (end - cursor) / 10;
      cursor = end;
    });
  }
  f.querySelector('#shots').innerHTML = shotFields(p, shots);
  track(f);
  autosave(state.data.me, item(), readEditorChanges());
  if (a === 'add') f.querySelector('#shots .shot:last-child textarea').focus();
}
function directorBox(i) {
  const notes = Array.isArray(i.revisionNotes) ? i.revisionNotes : [];
  return `<section class="panel stack director-box">
 <div class="spread"><div><strong>AI 导演微调</strong> <small>不消耗 Flow 积分</small></div>${i.hasPrevPlan ? action('undoStory', '撤回上版', 'small quiet') : ''}</div>
 ${notes.length ? `<div class="stack revision-notes"><small>来自审片标注（${notes.length} 条）：</small>${notes.map((a) => `<div class="note-row"><span class="note-badge">${h(trackLabel(a.track || a.lang))} · ${h(formatTimestamp(a.time))}${a.shotLabel ? ' · ' + h(a.shotLabel) : ''}</span><span class="note-body">${h((a.tags || []).join(' / '))}${a.tags?.length && a.note ? ' · ' : ''}${h(a.note || '')}</span></div>`).join('')}<div>${action('reviseByNotes', '按上面标注让 AI 导演改一版', 'small')}</div></div>` : ''}
 <form class="director-form" data-op="reviseStory">
  <input name="instruction" maxlength="500" placeholder="直接说怎么改，比如：第 2 镜泡芙先翻白眼再反问 / 整体节奏加快、台词更口语…" required>
  <button>AI 导演改一版</button>
 </form>
 </section>`;
}
function editor(i) {
  const edits = loadEdits(state.data.me, i);
  const p = { ...i.plan, ...edits };
  return `<div class="stack">${directorBox(i)}<form class="panel stack" data-op="inspect">
 <div class="spread"><h2>分镜脚本</h2><small role="status" id="save-status" data-item="${i.id}">${edits ? '已恢复编辑草稿' : '编辑时自动保存'}</small></div>
 <p class="hint">${p.puff ? (p.mode === 'dub' ? '两版共用底片和镜头时长。确认后先检查配音长度，再生成底片。' : '中英文各生成一条，爸爸开场，泡芙两版都要说话。') : i.kind === 'cards' ? '按旁白合成竖屏字卡，配音较长时会延长镜头。' : '每条视频使用整份脚本。修改和保存不消耗 Flow 积分。'}</p>
 ${field('标题', 'title', p.title, false, 'required maxlength="' + (i.kind === 'clip' ? 30 : 50) + '"')}
 <details><summary>发布文案${p.puff ? '与英文标题' : ''}</summary><div class="stack">${field('发布文案', 'copy', p.copy, true)}${p.puff ? field('英文标题', 'titleEn', p.titleEn) + field('英文文案', 'copyEn', p.copyEn, true) : ''}</div></details>
 <div class="spread timingbar"><strong id="timing"></strong>${action('average', '均分时长', 'small')}</div>
 <div id="shots">${shotFields(p, p.shots)}</div>
 <div class="spread">${action('add', '＋ 增加镜头')}<small>增删后自动均分时长</small></div>
 <div class="spread divider"><button type="submit" value="saveStory">保存草稿</button><button type="submit" value="inspect" class="primary">下一步 · 生成前检查 →</button></div>
 </form></div>`;
}
function checkStory(i) {
  const { plan: p, review: r } = i,
    card = i.kind === 'cards',
    test = state.data.items.find((x) => x.id === i.testId);
  const grok = isGrok(i.params);
  const waiting = test?.pending;
  const current = i.hasFrame ? '已上传或选用的图片' : p.puff || i.character ? '泡芙定妆照' : '仅用文字描述';
  const blocked =
    r.credits > 0 && state.data.balance && !state.data.balanceDirty && state.data.balance.credits < r.credits;
  return `<form class="panel stack" data-op="make">
 <div class="spread"><h2>生成前检查</h2>${action('editStory', '返回修改')}</div>
 <div class="bill"><div class="spread"><strong>${card ? '合成一条口播视频' : '共生成 ' + r.count + ' 条视频'}</strong><strong class="accent">${grok ? 'Grok 网页 · ' + r.grokRuns + ' 次' : '最多 ' + r.credits + ' 点'}</strong></div>
 <small>${card ? '本机配音与字幕，不消耗 Flow 积分。' : h(line(i.params)) + (p.puff ? (p.mode === 'dub' ? ' · 另计中英文配音用量' : ' · 中英文各 1 条') : '') + ' · ' + (grok ? '使用订阅额度，不扣 Flow 点数' : state.data.balance ? '上次余额 ' + state.data.balance.credits + ' 点' : '余额待同步')}</small></div>
 ${blocked ? '<p class="warn">当前余额不足，暂不能提交。</p>' : ''}
 ${r.warnings.map((x) => '<div class="warn">' + h(x) + '</div>').join('')}
 ${
   card
     ? ''
     : `<h3>${grok ? '参考图' : i.params.source === '素材' ? '参考素材' : '首帧'} · ${current}</h3>
 ${i.hasFrame ? '<img class="framecheck" src="/preview/' + i.id + '/image/view.webp" alt="已选画面">' : ''}
 ${
   test?.completed
     ? `<img class="framecheck" src="/preview/${test.id}/result0/view.webp" alt="试生成画面">
 <label class="field">本次使用<select required name="frameChoice"><option value="">请选择画面</option><option value="test">使用这张试图</option><option value="original">仍用原设置 · ${current}</option></select></label>`
     : waiting
       ? '<p class="running">正在试图，完成后可选择是否采用</p>'
       : `<input type="hidden" name="frameChoice" value="original">${test ? '<a class="warn" href="#' + test.id + '">查看试图任务</a>' : ''}
 ${!test || (test.state === 'failed' && !test.recoverable && !test.uncertain) ? action('testFrame', '先试一张画面 · 0 点') : ''}
 ${test?.uncertain ? '<p class="warn">试图中断，可继续使用原设置。请先核对试图结果，避免重复提交。</p>' : ''}
 <small>可选。用 Flow 试一张 1K 图片，占用 1 张免费额度。画面可作为${grok ? '参考图' : i.params.source === '素材' ? '参考素材' : '首帧'}，视频效果仍由模型生成。</small>`
 }
 `
 }
 <section class="stack divider"><h3>镜头顺序 · ${p.seconds} 秒</h3>${p.shots.map((s, k) => `<div><strong class="accent">${k + 1} · ${s.duration} 秒${s.en && s.enDuration !== s.duration ? ' / 英 ' + s.enDuration + ' 秒' : ''}</strong>　${h(s.camera)}<p>${h(s.visual)}</p><p class="hint">${h([s.sound, s.speaker, s.zh, s.en].filter(Boolean).join(' · '))}</p></div>`).join('')}</section>
 ${r.prompts.map((v, k) => '<details class="divider"><summary>核对' + (r.prompts.length === 2 ? (k ? '英文' : '中文') : '') + (grok ? ' Grok' : ' Flow') + ' 提示词</summary><pre>' + h(v) + '</pre></details>').join('')}
 ${check('checkStory', '已核对画面、台词、时长和用量')}
 <button class="primary" ${waiting || blocked ? 'disabled' : ''}>${card ? '确认合成口播' : grok ? '确认使用 Grok · ' + r.grokRuns + ' 次' : '确认生成 ' + r.count + ' 条视频 · 最多 ' + r.credits + ' 点'}</button>
 <small>确认后才开始制作。参数或点数超出预期时会停止，完成后还需审片和确认发布。</small></form>`;
}
function readEditorChanges() {
  const f = $('form[data-op="inspect"]');
  if (!f) return null;
  const d = new FormData(f);
  return {
    title: String(d.get('title') ?? ''),
    copy: String(d.get('copy') ?? ''),
    titleEn: d.has('titleEn') ? String(d.get('titleEn') ?? '') : undefined,
    copyEn: d.has('copyEn') ? String(d.get('copyEn') ?? '') : undefined,
    shots: readShots(f),
  };
}
function isEditorDirty(plan, changes) {
  if (!plan || !changes) return false;
  if ((changes.title || '').trim() !== (plan.title || '').trim()) return true;
  if ((changes.copy || '').trim() !== (plan.copy || '').trim()) return true;
  if (
    plan.puff &&
    ((changes.titleEn || '').trim() !== (plan.titleEn || '').trim() ||
      (changes.copyEn || '').trim() !== (plan.copyEn || '').trim())
  )
    return true;
  if (changes.shots.length !== plan.shots.length) return true;
  return changes.shots.some((s, k) => {
    const o = plan.shots[k];
    return (
      Number(s.duration) !== Number(o.duration) ||
      (plan.puff && Number(s.enDuration) !== Number(o.enDuration ?? o.duration)) ||
      (s.visual || '') !== (o.visual || '') ||
      (s.camera || '') !== (o.camera || '') ||
      (s.sound || '') !== (o.sound || '') ||
      (s.zh || '') !== (o.zh || '') ||
      ((plan.puff || plan.mode === 'clip') && (s.speaker || '') !== (o.speaker || '')) ||
      (plan.puff && (s.en || '') !== (o.en || ''))
    );
  });
}

export { checkStory, editor, track, readEditorChanges, modifyShots, readShots, isEditorDirty };
