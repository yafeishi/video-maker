import { downloadMedia } from './download.js';
import { initialMode, optionsFor, normalized, price, pool, labels, isGrok, grokModel } from './parameters.js';
import { REVIEW_TAGS, trackLabel, formatTimestamp, shotAtTime, suggestCodeRender } from './review-helpers.js';
import {shotGuide,insertShotTerm,loadEdits,autosave,clearEdits,logoutEdits} from './editor-tools.js';
const $ = (s) => document.querySelector(s),
  app = $('#app'),
  modal = $('#modal');
const h = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const time = (n) =>
  new Date(n).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
const types = { image: '生图', clip: '视频', puff: '泡芙双语', cards: '知识口播' };
const keys = {
  model: '模型',
  ratio: '画幅',
  source: '输入方式',
  size: '分辨率',
  seconds: '时长',
  thinking: '思考强度',
  count: '数量',
};
const prompts = {
  image: '描述你想看到的画面、光线和风格…',
  clip: '写下场景、镜头运动、动作和声音…',
  puff: '今天爸爸和泡芙会聊什么？',
  cards: '你想用 30 秒讲清楚什么？',
};
const examples = {
  image: '白瓷小狗坐在青苹果旁，清晨窗光，低机位，浅景深',
  clip: '一颗绿苹果沿桌面滚动，镜头缓慢跟随，在小狗鼻尖前停下。只有自然环境声。',
  puff: '爸爸问泡芙为什么把闹钟藏起来，泡芙说周一也该休息。',
  cards: '为什么手机拍风扇，叶片看起来在倒转？',
};
const action = (act, title, cls = '', attrs = '') =>
  '<button type="button" class="' + cls + '" data-act="' + act + '" ' + attrs + '>' + h(title) + '</button>';
const check = (name, label, value = 'yes', checked = false) =>
  '<label class="row"><input type="checkbox" name="' +
  name +
  '" value="' +
  h(value) +
  '" ' +
  (checked ? 'checked' : '') +
  '>' +
  h(label) +
  '</label>';
const field = (label, name, v = '', area = false, attrs = '') =>
  '<label class="field">' +
  h(label) +
  (area
    ? '<textarea name="' + name + '" ' + attrs + '>' + h(v) + '</textarea>'
    : '<input name="' + name + '" value="' + h(v) + '" ' + attrs + '>') +
  '</label>';
const fmt = (k, v) => (k === 'seconds' ? v + ' 秒' : k === 'count' ? '×' + v : v);
const line = (p) =>
  Object.entries(p || {})
    .map(([k, v]) => (k === 'thinking' ? '思考 ' + v : fmt(k, v)))
    .join(' · ');
let opsSeed = null;
let focusTopic = false;
let refNotes = '';
let reviewExpanded = false;
let lastReviewTrack = '';
let lastUpdate = 0;
let upload = '',
  voice = 'sync';
let data,
  mode = initialMode(location.search),
  settings = {},
  topic = '',
  frame = '',
  timer,
  loading = false,
  submitting = false;
const page = () => location.hash.slice(1);
const item = () => data?.items.find((i) => i.id === page());
function toast(msg) {
  const n = $('#notice');
  n.textContent = msg;
  n.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (n.hidden = true), 5500);
}
async function api(url, body) {
  const r = await fetch(
    '/' + url,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  );
  const result = await r.json();
  if (r.status === 401) {
    logoutEdits();
    opsSeed = null;
    refNotes = '';
    reviewExpanded = false;
    topic = frame = upload = '';
    data = null;
    render();
    if (url === 'data') return null;
  }
  if (!r.ok) throw Error(result.error || '请稍后再试');
  return result;
}
async function update(force = false) {
  if (loading && !force) return;
  loading = true;
  try {
    const previous = data,
      was = item()?.pending || item()?.error || (item()?.review && item()?.testId && data.items.find(x=>x.id===item().testId)?.pending),
      hash = page(),
      d = await api('data');
    if (!d) return;
    data = d;
    lastUpdate = Date.now();
    if (
      force ||
      ((was || hash === 'library' || item()?.pending) &&
        JSON.stringify(previous?.items) !== JSON.stringify(d.items))
    )
      render();
    else if (!hash && $('#meter')) {
      const content = meter();
      if ($('#meter').innerHTML !== content) $('#meter').innerHTML = content;
      const recent = list(3);
      if ($('#recent') && JSON.stringify(previous?.items) !== JSON.stringify(d.items))
        $('#recent').innerHTML = recent;
      if (mode === 'image') {
        const q = d.quota.find((x) => x.name === pool(settings.image)),
          button = $('.composer .primary');
        button.disabled = !!(q.limit && q.used + q.pending + settings.image.count > q.limit);
        $('.bottom small').textContent = button.disabled
          ? '本轮额度不足'
          : '今日已用 ' + q.today + ' 张 · 每日免费 ' + (q.limit ?? '—') + ' 张';
      }
    }
  } catch (e) {
    toast(e.message);
  } finally {
    loading = false;
  }
}
function grokMeter(){
  const g=data.grok;
  if(!g)return '';
  return `<section class="stack divider">
    <div class="spread"><strong>${h(g.plan||'Grok 网页')} · 视频</strong>${action('refreshGrok','刷新 Grok','small')}</div>
    <div class="spread"><span>每周订阅已用 <b class="accent">${g.percent==null?'待同步':g.percent+'%'}</b></span><span>今天工作台已生成 <b>${g.today}</b> 条${g.pending?' · 制作中 '+g.pending+' 项':''}</span></div>
    ${g.percent==null?'':'<progress max="100" value="'+g.percent+'"></progress>'}
    <small>${g.at?time(g.at)+' 同步 · '+h(g.reset)+' 重置 · ':''}${g.dirty?'待更新 · ':''}周用量包含其他 Grok 操作，网页未提供视频剩余条数。</small>
    ${g.included===false||g.percent>=100?'<small class="warn">无法确认有可用的订阅内额度，提交前将重新核对。</small>':''}
  </section>`;
}
function meter() {
  const b = data.balance;
  const q = data.quota;
  return `<div class="spread"><h2>${h(b?.plan === 'PRO' ? 'Pro' : b?.plan || 'Flow')} 每日免费额度</h2><div class="flex"><small>Nano Banana 3 · 今天已用 ${q.reduce((n, x) => n + x.today, 0)} 张</small>${action('refresh', '刷新', 'small')}</div></div>
 <div class="meters">${q
   .map(
     (
       x,
     ) => `<div class="bucket ${mode === 'image' && x.name === pool(settings.image) ? 'current' : ''}"><div class="spread"><strong>${labels[x.name]}</strong><span>每日免费 <b>${x.limit ?? '—'}</b> 张</span></div>
 <div>今天已用 <b class="accent">${x.today}</b> 张${x.pending ? ' · 制作中 ' + x.pending + ' 张' : ''}</div>
 <progress value="${x.used}" max="${x.limit || 1}"></progress><small>本轮已用 ${x.used} 张 · ${x.reset ? '预计 ' + time(x.reset) + ' 重置' : '首张起算 24 小时'}</small></div>`,
   )
   .join('')}</div>
 <p class="hint">按北京时间统计已确认出图，含今日补录 ${q.reduce((n, x) => n + x.manual, 0)} 张。未登记的站外生成不计入。每日免费额度为方案上限，每档自首张起 24 小时重置。</p>
 ${['clip', 'puff'].includes(mode) && b ? `<small>Flow 视频余额 ${b.credits} 点 · ${data.balanceDirty ? '待更新' : time(b.at) + ' 同步'} · 点数重置 ${h(b.reset)}</small>` : ''}${grokMeter()}`;
}
function placeholder(i, k = 0) {
  const bytes = i.quick?.[k];
  return bytes && /^[a-zA-Z0-9+/=]+$/.test(bytes)
    ? 'style="background-image:url(data:image/webp;base64,' + bytes + ')"'
    : '';
}
function list(max) {
  const archived = page() === 'archive';
  const selected = data.items.filter((i) => !!i.archived === archived);
  return selected.length
    ? `<div class="projects">${selected
        .slice(0, max)
        .map(
          (i) =>
            `<a class="project" href="#${i.id}"><div class="thumb" ${placeholder(i)}>${i.completed ? '<img loading="lazy" decoding="async" alt="" src="/preview/' + i.id + '/' + (i.kind!=='clip' && i.plan?.shots ? 'cover' : 'result0') + '/thumb.webp">' : ''}<span class="pill">${types[i.kind]} · ${h(i.status)}</span></div><h3>${h(i.title)}</h3><small>${time(i.created)} · ${h(i.params.model || '30 秒')}</small></a>`,
        )
        .join('')}</div>`
    : archived
      ? '<div class="empty">没有归档作品。</div>'
      : '<div class="empty">写下第一个想法，生成的作品会保存在这里。</div>';
}
function renderTrackHint() {
  if (mode !== 'clip') return '';
  const hit = suggestCodeRender(topic);
  if (!hit) return '';
  return '<div class="track-hint"><span>' + h(hit.reason) + '</span>' + action('switchCards', '切到知识口播 · 0 点', 'small') + '</div>';
}
function home() {
  if(isGrok(settings[mode])&&!data.grok) return '<div class="panel stack">Grok 尚未绑定，请联系管理员。'+action('resetVideo','返回默认视频设置')+'</div>';
  const p = (settings[mode] = normalized(mode, settings[mode]));
  const opts = optionsFor(mode, p);
  if(opts.model&&!data.grok)opts.model=opts.model.filter(v=>v!==grokModel);
  const grok=isGrok(p);
  const images = data.items.filter((i) => i.completed && i.kind === 'image');
  const q = data.quota.find((x) => x.name === pool(p));
  const frameOpt = images
    .flatMap((i) =>
      i.outputs.map(
        (o, k) =>
          `<option value="${i.id}:${k}" ${frame === i.id + ':' + k ? 'selected' : ''}>${h(i.title.slice(0, 22))} #${k + 1}</option>`,
      ),
    )
    .join('');
  const limit = mode === 'image' && q.limit && q.used + q.pending + p.count > q.limit;
  return `<h1>今天想做点什么？</h1>
 ${guide(0)}
 <p class="hint">${mode==='image'?'图片可用作视频首帧。选「视频」先写分镜，检查完再花积分。':'写清主角、场景、动作和结尾。先生成分镜，检查通过后由你确认制作。'}</p>
 <div class="hero"><form class="composer" data-op="create">
 <div class="modes">${Object.keys(types)
   .map((k) => action(k, types[k], mode === k ? 'selected' : ''))
   .join('')}</div>
 <textarea name="topic" id="topic" aria-label="创意" maxlength="${['image', 'clip'].includes(mode) ? 3000 : 200}" required placeholder="${mode === 'image' && frame ? '说说想改哪里，比如换暖光、虚化背景、换个表情…' : prompts[mode]}">${h(topic)}</textarea>
  ${mode === 'clip' ? '<div id="track-hint">' + renderTrackHint() + '</div>' : ''}
  ${mode === 'image' && frame ? '<div class="chip">已挂参考图 · 只改你提到的地方，其余保持原图' + action('unframe', '移除参考图', 'quiet small') + '</div>' : ''}
  ${mode === 'puff' && opsSeed ? '<div class="chip">' + h(opsSeed.label) + action('unseed', '移除参考', 'quiet small') + '</div>' : ''}
 <div class="flex">${action('sample', '＋ 试用示例', 'quiet example')}</div>
 ${mode !== 'image' ? '<details class="ref-notes"' + (refNotes ? ' open' : '') + '><summary>粘贴参考笔记/素材（可选）</summary><textarea id="refNotes" name="refNotes" maxlength="1500" placeholder="可粘贴墨问笔记、公众号摘录或运营素材，系统会自动提炼要点写原创分镜…">' + h(refNotes) + '</textarea></details>' : ''}
 <div class="params">${Object.entries(opts)
   .map(
     ([key, values]) =>
       `<label class="field">${keys[key]}<select data-key="${key}">${values.map((v) => `<option ${v === p[key] ? 'selected' : ''} value="${v}">${fmt(key, v)}</option>`).join('')}</select></label>`,
   )
   .join('')}
 ${
   mode !== 'cards'
     ? `<label class="field frame">${p.source === '帧' ? '首帧' : '参考图'}<select id="frame"><option value="">${mode === 'puff' ? '泡芙定妆照' : '不添加'}</option>${mode !== 'puff' ? '<option value="puff" ' + (frame === 'puff' ? 'selected' : '') + '>泡芙定妆照</option>' : ''}${frameOpt}${upload ? '<option selected value="upload">本机图片</option>' : ''}</select></label>
 <label class="btn small upload">上传图片<input type="file" accept="image/png,image/jpeg,image/webp" id="upload"></label>
 ${mode === 'puff' ? '<label class="field frame">声音<select id="voice"><option value="sync">'+(grok?'Grok':'Flow')+' 同期声</option><option value="dub" ' + (voice === 'dub' ? 'selected' : '') + '>固定声线配音</option></select></label>' : ''}`
     : '<small>自动撰写分镜 · 30 秒竖屏 · 中文配音和字幕</small>'
 }</div>
 ${grok?'<p class="hint">使用 Grok 网页订阅。可添加参考图，构图由模型决定。提交前核对订阅，额度不足即停止。</p>':''}
 <div class="bottom"><small>${grok?'确认后提交 Grok '+(mode==='puff'&&voice==='sync'?2:1)+' 次 · 不扣 Flow 点数'+(mode==='puff'&&voice==='dub'?' · 另计配音':''):mode === 'image' ? (limit ? '本轮额度不足' : '今日已用 ' + q.today + ' 张 · 每日免费 ' + (q.limit ?? '—') + ' 张') : mode === 'clip' ? '分镜 0 点 · 确认制作后最多 '+price(p)+' 点' : mode === 'puff' ? '中英各 1 条 · ' + (voice === 'dub' ? '另计配音 · ' : '') + '预计 ' + (voice === 'dub' ? 1 : 2) * price(p) + ' 点' : '先审稿，再合成'}</small>
 <button class="primary" ${limit ? 'disabled' : ''}>${mode === 'image' ? '生成 ' + p.count + ' 张图' : '生成分镜脚本 · 0 点'} ↗</button></div></form>
 <aside class="spotlight"><img src="/sample.jpg" alt="白瓷比熊与绿色场记板"><span class="pill">Flow · 实拍风格</span><div><h2>让画面动起来</h2><small>完成图片后，选择「用作首帧」继续拍。</small></div></aside></div>
 <section class="panel" id="meter">${meter()}</section><div class="spread section"><h2>最近作品</h2><a class="sub" href="#library">查看全部 →</a></div><div id="recent">${list(3)}</div>`;
}
function guide(step=0){
 const names=['写创意','审分镜','生成前检查','生成视频','审片发布'];
 return `<nav class="flowline" aria-label="视频创作流程">${names.map((label,i)=>`<span class="${i<step?'past':i===step?'now':''}" ${i===step?'aria-current="step"':''}><b>${i<step?'✓':i+1}</b>${label}</span>`).join('')}</nav>`;
}
function shotFields(plan,shots){
 return shots.map((s,k)=>{
 const name=String(k+1).padStart(2,'0'),clip=plan.mode==='clip',card=plan.mode==='cards';
 const timeField=(key,value,label)=>field(label,key+k,value,false,'type="number" step="0.1" min="0.5" max="20" required');
 return `<section class="shot" data-shot="${k}">
 <div class="spread"><strong class="accent">镜头 ${name}　<span class="range"></span></strong>
 <div class="row">${k?action('up','上移','small'):''}${k<shots.length-1?action('down','下移','small'):''}${shots.length>2?action('drop','删除','quiet small'):''}</div></div>
 <div class="timings">
 ${timeField('duration',s.duration,plan.mode==='dub'?'中英共用秒数':plan.puff?'中文秒数':'时长（秒）')}
 ${plan.puff?(plan.mode==='dub'?'':timeField('enDuration',s.enDuration??s.duration,'英文秒数'))+'<label class="field">说话人<select name="speaker'+k+'"><option>爸爸</option><option '+(s.speaker==='泡芙'?'selected':'')+'>泡芙</option></select></label>':clip?field('说话人（可选）','speaker'+k,s.speaker,false,'maxlength="24"'):''}
 </div>
 ${field(card?'画面备注（供编排参考）':'画面与动作','visual'+k,s.visual,true,'maxlength="300" required')}
 ${card?'':'<div class="fields">'+field('景别与运镜','camera'+k,s.camera,false,'maxlength="80" placeholder="例如，近景缓慢推进"')+field('声音与环境','sound'+k,s.sound,false,'maxlength="100" placeholder="例如，雨声渐弱"')+'</div>'}
 ${card?'':shotGuide(h)}
 ${field(clip?'台词（留空表示无对白）':card?'旁白与字幕':'中文台词','zh'+k,s.zh,false,clip?'maxlength="120"':'maxlength="64" required')}
 ${plan.puff?field('英文台词','en'+k,s.en,false,'maxlength="120" required'):''}
 </section>`;
 }).join('');
}
function readShots(f){
 const d=new FormData(f);
 return Array.from(f.querySelectorAll('[data-shot]'),(_,k)=>{
 const val=key=>String(d.get(key+k)??'').trim();
 return {duration:Number(val('duration')),enDuration:Number(val('enDuration')||val('duration')),speaker:val('speaker'),visual:val('visual'),camera:val('camera'),sound:val('sound'),zh:val('zh'),en:val('en')};
 });
}
function track(f){
 const shots=readShots(f),p=item().plan;
 let zh=0,en=0;
 f.querySelectorAll('.range').forEach((label,k)=>{
 const a=zh,b=en;
 zh+=shots[k].duration;en+=shots[k].enDuration;
 label.textContent=a.toFixed(1)+'–'+zh.toFixed(1)+'s'+(p.puff?' · 英 '+b.toFixed(1)+'–'+en.toFixed(1)+'s':'');
 });
 const meter=f.querySelector('#timing');
 meter.textContent=shots.length+' 镜 · '+zh.toFixed(1)+' / '+p.seconds+' 秒'+(p.puff?' · 英文 '+en.toFixed(1)+' / '+p.seconds+' 秒':'');
 const invalid=Math.abs(zh-p.seconds)>.001||p.puff&&Math.abs(en-p.seconds)>.001;
 meter.className=invalid?'warn':'accent';
 if(invalid)meter.textContent+=' · 请调整时长';
}
function modifyShots(b,a){
 const f=b.closest('form'),p=item().plan,shots=readShots(f);
 const k=Number(b.closest('[data-shot]')?.dataset.shot);
 if(a==='up'||a==='down'){
 const n=k+(a==='up'?-1:1);
 [shots[k],shots[n]]=[shots[n],shots[k]];
 }else if(a==='drop'){
 if(shots.length<=2||!confirm('移除这一个镜头？'))return;
 shots.splice(k,1);
 }else if(a==='add'){
 if(shots.length>=Math.min(16,p.seconds*2))return toast('镜头数已达此时长上限');
 shots.push({duration:1,enDuration:1,speaker:p.puff?'泡芙':''});
 }
 if(['drop','add','average'].includes(a)){
 let cursor=0;
 shots.forEach((s,i)=>{
 const end=Math.round(p.seconds*10*(i+1)/shots.length);
 s.duration=s.enDuration=(end-cursor)/10;cursor=end;
 });
 }
 f.querySelector('#shots').innerHTML=shotFields(p,shots);
 track(f);
 autosave(data.me,item(),readEditorChanges());
 if(a==='add')f.querySelector('#shots .shot:last-child textarea').focus();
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
 const edits=loadEdits(data.me,i);
 const p={...i.plan,...edits};
 return `<div class="stack">${directorBox(i)}<form class="panel stack" data-op="inspect">
 <div class="spread"><h2>分镜脚本</h2><small role="status" id="save-status" data-item="${i.id}">${edits?'已恢复编辑草稿':'编辑时自动保存'}</small></div>
 <p class="hint">${p.puff?(p.mode==='dub'?'两版共用底片和镜头时长。确认后先检查配音长度，再生成底片。':'中英文各生成一条，爸爸开场，泡芙两版都要说话。'):i.kind==='cards'?'按旁白合成竖屏字卡，配音较长时会延长镜头。':'每条视频使用整份脚本。修改和保存不消耗 Flow 积分。'}</p>
 ${field('标题','title',p.title,false,'required maxlength="'+(i.kind==='clip'?30:50)+'"')}
 <details><summary>发布文案${p.puff?'与英文标题':''}</summary><div class="stack">${field('发布文案','copy',p.copy,true)}${p.puff?field('英文标题','titleEn',p.titleEn)+field('英文文案','copyEn',p.copyEn,true):''}</div></details>
 <div class="spread timingbar"><strong id="timing"></strong>${action('average','均分时长','small')}</div>
 <div id="shots">${shotFields(p,p.shots)}</div>
 <div class="spread">${action('add','＋ 增加镜头')}<small>增删后自动均分时长</small></div>
 <div class="spread divider"><button type="submit" value="saveStory">保存草稿</button><button type="submit" value="inspect" class="primary">下一步 · 生成前检查 →</button></div>
 </form></div>`;
}
function checkStory(i){
 const {plan:p,review:r}=i,card=i.kind==='cards',test=data.items.find(x=>x.id===i.testId);
 const grok=isGrok(i.params);
 const waiting=test?.pending;
 const current=i.hasFrame?'已上传或选用的图片':p.puff||i.character?'泡芙定妆照':'仅用文字描述';
 const blocked=r.credits>0&&data.balance&&!data.balanceDirty&&data.balance.credits<r.credits;
 return `<form class="panel stack" data-op="make">
 <div class="spread"><h2>生成前检查</h2>${action('editStory','返回修改')}</div>
 <div class="bill"><div class="spread"><strong>${card?'合成一条口播视频':'共生成 '+r.count+' 条视频'}</strong><strong class="accent">${grok?'Grok 网页 · '+r.grokRuns+' 次':'最多 '+r.credits+' 点'}</strong></div>
 <small>${card?'本机配音与字幕，不消耗 Flow 积分。':h(line(i.params))+(p.puff?(p.mode==='dub'?' · 另计中英文配音用量':' · 中英文各 1 条'):'')+' · '+(grok?'使用订阅额度，不扣 Flow 点数':data.balance?'上次余额 '+data.balance.credits+' 点':'余额待同步')}</small></div>
 ${blocked?'<p class="warn">当前余额不足，暂不能提交。</p>':''}
 ${r.warnings.map(x=>'<div class="warn">'+h(x)+'</div>').join('')}
 ${card?'':`<h3>${grok?'参考图':i.params.source==='素材'?'参考素材':'首帧'} · ${current}</h3>
 ${i.hasFrame?'<img class="framecheck" src="/preview/'+i.id+'/image/view.webp" alt="已选画面">':''}
 ${test?.completed?`<img class="framecheck" src="/preview/${test.id}/result0/view.webp" alt="试生成画面">
 <label class="field">本次使用<select required name="frameChoice"><option value="">请选择画面</option><option value="test">使用这张试图</option><option value="original">仍用原设置 · ${current}</option></select></label>`:
 waiting?'<p class="running">正在试图，完成后可选择是否采用</p>':
 `<input type="hidden" name="frameChoice" value="original">${test?'<a class="warn" href="#'+test.id+'">查看试图任务</a>':''}
 ${!test||test.state==='failed'&&!test.recoverable&&!test.uncertain?action('testFrame','先试一张画面 · 0 点'):''}
 ${test?.uncertain?'<p class="warn">试图中断，可继续使用原设置。请先核对试图结果，避免重复提交。</p>':''}
 <small>可选。用 Flow 试一张 1K 图片，占用 1 张免费额度。画面可作为${grok?'参考图':i.params.source==='素材'?'参考素材':'首帧'}，视频效果仍由模型生成。</small>`}
 ` }
 <section class="stack divider"><h3>镜头顺序 · ${p.seconds} 秒</h3>${p.shots.map((s,k)=>`<div><strong class="accent">${k+1} · ${s.duration} 秒${s.en&&s.enDuration!==s.duration?' / 英 '+s.enDuration+' 秒':''}</strong>　${h(s.camera)}<p>${h(s.visual)}</p><p class="hint">${h([s.sound,s.speaker,s.zh,s.en].filter(Boolean).join(' · '))}</p></div>`).join('')}</section>
 ${r.prompts.map((v,k)=>'<details class="divider"><summary>核对'+(r.prompts.length===2?k?'英文':'中文':'')+(grok?' Grok':' Flow')+' 提示词</summary><pre>'+h(v)+'</pre></details>').join('')}
 ${check('checkStory','已核对画面、台词、时长和用量')}
 <button class="primary" ${waiting||blocked?'disabled':''}>${card?'确认合成口播':grok?'确认使用 Grok · '+r.grokRuns+' 次':'确认生成 '+r.count+' 条视频 · 最多 '+r.credits+' 点'}</button>
 <small>确认后才开始制作。参数或点数超出预期时会停止，完成后还需审片和确认发布。</small></form>`;
}
function publicLink(url,label) {
  return url ? '<a class="profile-url" target="_blank" rel="noopener noreferrer" href="'+h(url)+'">'+h(label)+' ↗<br>'+h(url)+'</a>' : '';
}
function accountLinks(g){
  return ['dy','yt'].map(k=>g[k]?publicLink(g.bindings[k].home,(k==='dy'?'抖音':'YouTube')+' · '+g[k]):'').join('');
}
function publication(i) {
  const targets = data.groups
    .flatMap((g) =>
      ['dy', 'yt']
        .filter((k) => g[k] && g.bindings[k].home && !i.posts.some((t) => !t.retryable && t.platform === k && t.destination === g.bindings[k].destination))
        .map(
          (k) =>
            `<option data-home="${h(g.bindings[k].home)}" data-binding="${g.bindings[k].version}" data-name="${h(g[k])}" value="${g.id}:${k}">${h(g.label)} · ${k === 'dy' ? '抖音' : 'YouTube'} · ${h(g[k])}${k === 'yt' && i.plan.puff ? '（英文）' : ''}</option>`,
        ),
    )
    .join('');
  return `<div class="panel stack"><h2>发布作品</h2>
 ${i.posts.map((t) => `<div class="post-record"><strong>${h(t.account)} · ${h(t.receipt ? '回执 ' + t.receipt : t.step)}</strong>${publicLink(t.work,'查看作品')}${publicLink(t.home,'账号主页')}</div>`).join('')}
 ${
   targets
     ? `<form data-op="publish" class="stack"><label class="field">发布账号<select name="target" required><option value="">请选择账号</option>${targets}</select></label>
 <div id="preview"></div><small>将公开发布并声明 AI 生成。</small><button class="primary">核对并发布</button></form>`
     : '<small>暂无其他可用账号。</small>'
 }</div>`;
}
function reviewNotesBody(i) {
  const annotations = Array.isArray(i.annotations) ? i.annotations : [];
  return (annotations.length
    ? `<div class="stack note-list">${annotations.map((a) => `<div class="note-row"><button type="button" class="note-badge" data-act="seekNote" data-track="${h(a.track || a.lang)}" data-time="${a.time}">[${h(trackLabel(a.track || a.lang))} · ${h(formatTimestamp(a.time))}${a.shotLabel ? ' · ' + h(a.shotLabel) : ''}]</button><span class="note-body">${h((a.tags || []).join(' / '))}${a.tags?.length && a.note ? ' · ' : ''}${h(a.note || '')}</span>${action('delNote', '×', 'quiet small', 'data-note-id="' + h(a.id) + '" aria-label="删除标注"')}</div>`).join('')}</div>`
    : '<small class="hint">暂无标注。播放时点「标注当前时间点」或按 M 键记录问题。</small>') +
    (i.plan?.shots
      ? `<form class="spread review-revise" data-op="reviseFromReview">${annotations.length ? check('aiRevise', '由 AI 导演先按标注改一版', 'yes', true) : '<small>新建草稿不会影响原成品与发布记录</small>'}<button class="${annotations.length ? 'primary' : ''}">${annotations.length ? '按标注新建修改版' : '新建修改版草稿'}</button></form>`
      : '');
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
  if (plan.puff && ((changes.titleEn || '').trim() !== (plan.titleEn || '').trim() || (changes.copyEn || '').trim() !== (plan.copyEn || '').trim())) return true;
  if (changes.shots.length !== plan.shots.length) return true;
  return changes.shots.some((s, k) => {
    const o = plan.shots[k];
    return Number(s.duration) !== Number(o.duration) ||
      (plan.puff && Number(s.enDuration) !== Number(o.enDuration ?? o.duration)) ||
      (s.visual || '') !== (o.visual || '') ||
      (s.camera || '') !== (o.camera || '') ||
      (s.sound || '') !== (o.sound || '') ||
      (s.zh || '') !== (o.zh || '') ||
      ((plan.puff || plan.mode==='clip') && (s.speaker || '') !== (o.speaker || '')) ||
      (plan.puff && (s.en || '') !== (o.en || ''));
  });
}
function review(i) {
  const langs = i.plan?.puff ? ['zh', 'en'] : ['zh'];
  const clip = i.kind === 'clip';
  const players = clip ? i.outputs.map((_, n) => 'result' + n) : langs;
  const annotations = Array.isArray(i.annotations) ? i.annotations : [];
  return `<div class="stack panel review-panel">
 <div class="spread"><h2>${i.state === 'approved' ? '已确认成片' : '审片'}</h2>${action('toggleExpand', reviewExpanded ? '退出放大 (Esc)' : '放大审片 (F)', 'small quiet')}</div>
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
 ${i.state === 'approved' ? '' : (clip ? field('标题', 'title', i.plan?.title||'', false, 'maxlength="30" required') + field('发布文案', 'copy', i.plan?.copy||'', true, 'required') + check('heard', '已检查画面和声音', 'zh') : '') + '<button class="primary">确认成片，选择发布账号</button>'}</form>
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
function recoveryPanel(i){
  const r=i.recovery;
  if(!r)return '';
  const names=langs=>langs.map(x=>x==='en'?'英文':'中文').join('、');
  const voice=i.plan.mode==='dub'?'沿用已有配音，缺少的录音另计配音用量。':'';
  return `<form class="panel stack" data-op="resume"><h2>继续制作</h2>
  ${r.reuse.length?'<div>沿用原片 · '+names(r.reuse)+'</div>':''}
  ${r.fetch.length?'<div>仅取回原片 · '+names(r.fetch)+' · 0 点</div>':''}
  ${r.create.length?'<div>尚需生成 · '+names(r.create)+'</div>':''}
  <small>沿用已确认的分镜及首帧。${voice}</small>
  ${r.blocked.length?'<p class="warn">'+names(r.blocked)+'提交结果待核对。请管理员先检查原项目，避免重复扣费。</p>':
  '<button class="primary">'+(r.grokRuns?'仅补生成 '+names(r.create)+' · Grok '+r.grokRuns+' 次':r.credits?'仅补生成 '+names(r.create)+' · 最多 '+r.credits+' 点':r.fetch.length?'取回并重新合成 · 0 点':'重新合成 · 0 点')+'</button>'}
  </form>`;
}
function detail(i) {
  const image = i.kind === 'image';
  const media =
    image && i.completed
      ? i.outputs
          .map(
            (o, k) =>
              `<div class="panel stack"><img class="cover" ${placeholder(i, k)} width="${o.width}" height="${o.height}" decoding="async" loading="${k ? 'lazy' : 'eager'}" fetchpriority="${k ? 'low' : 'high'}" src="/preview/${i.id}/result${k}/view.webp" data-original="/media/${i.id}/result${k}"  alt="生成图片 ${k + 1}"><div class="spread">${action('downloadMedia', '下载原图 · ' + o.width + ' × ' + o.height, '', 'data-asset="result' + k + '"')}<div class="row">${action('adjust', '调整图片', '', 'data-index="' + k + '"')}${action('reuse', isGrok(settings.clip)?'用作视频参考图':'用作首帧', 'primary', 'data-index="' + k + '"')}</div></div></div>`,
          )
          .join('')
      : '';
  return `<a class="sub" href="#library">← 作品库</a>${i.parent?'<a class="btn small" href="#'+i.parent+'">'+(image?'返回分镜':'查看原作品')+'</a>':''}${image?'':guide(i.completed?4:i.state==='draft'?i.review?2:1:3)}<section class="stage${reviewExpanded && !image && i.completed ? ' review-expanded' : ''}"><div class="stack">
 <h1>${h(i.title)}</h1>
 ${i.recoverable && !i.pending ? '<form class="panel stack" data-op="restore"><p>已生成，下载尚未完成。可从原项目取回，不会重复扣费。</p><button class="primary">取回原文件</button></form>' : i.error ? '<p class="warn">' + h(i.error) + '</p>' : ''}
 ${recoveryPanel(i)}
 ${i.pending ? '<div class="panel stack"><div class="running">' + h(i.status) + '</div><small>可离开页面，稍后在作品库查看进度。</small></div>' : i.state === 'draft' ? i.review?checkStory(i):editor(i) : image ? media : i.completed ? review(i) : ''}</div>
 <aside class="stack side"><section class="stack panel"><h2>${types[i.kind]} · ${h(i.status)}</h2>
 <small>${time(i.created)}</small><p>${h(line(i.params))}</p>
 ${image && i.flowPrompt && i.flowPrompt !== i.title ? '<details class="divider prompt-detail"><summary>查看实际送出提示词</summary><p class="prompt-text">' + h(i.flowPrompt) + '</p></details>' : ''}
 ${(i.receipts || []).map((r) => `<div class="divider"><div class="accent">${isGrok(r.actual)?'Grok 网页 · 1 条':'Flow · '+r.cost+' 点'} ${h(r.lang)}</div><small>${h(line(r.actual))}</small></div>`).join('')}
 ${isGrok(i.params)&&i.outputs?.length?'<small>原片尺寸 '+i.outputs[0].width+' × '+i.outputs[0].height+'</small>':''}
 ${i.hasFrame ? '<img class="mini" alt="参考图" src="/preview/' + i.id + '/image/mini.webp">' : ''}
 ${i.completed && i.kind!=='clip' && i.plan?.shots ? action('downloadMedia', '下载封面', '', 'data-asset="cover"') : ''}
 ${i.plan?.shots?action('exportStory','下载分镜脚本','small'):''}
 ${!i.pending ? action('archive', i.archived ? '移回作品库' : '归档作品', 'quiet small') : ''}
 ${!i.pending ? (i.plan?.shots ? '<form data-op="revise"><button>复制分镜再修改</button></form>' : '') + action('again', '沿用设置新建') : ''}</section>
 ${i.state === 'approved' && !i.pending ? publication(i) : ''}</aside></section>`;
}
function admin() {
  const groups = (u) =>
    data.groups.map((g) => check('groups', g.label, g.id, u?.groups.includes(g.id))).join('');
  return `<h1>账号管理</h1><div class="stage"><section class="stack">
 <form class="panel stack" data-op="invite"><h2>添加成员</h2>${field('名字', 'name', '', false, 'required')}<div class="flex">${groups()}</div><small>选中可发布的账号组，成员仅能查看自己的作品。登录码只显示一次。</small><button class="primary">生成登录码</button></form>
 ${data.users
   .filter((u) => u.id !== 'admin')
   .map(
     (u) =>
       `<form class="panel stack" data-op="grant" data-id="${u.id}"><h2>${h(u.name)}</h2><div class="flex">${groups(u)}${check('disabled', '停用成员', 'yes', u.disabled)}</div><button>保存权限</button></form>`,
   )
   .join('')}
 <form class="panel stack" data-op="record"><h2>补录站外生图</h2><small>仅填写最近 24 小时经核实的 Nano Banana 3 成功张数。工作台出图自动记录，无需重复填写。</small>
 <div class="fields"><label class="field">分辨率<select name="size"><option>2K</option><option>1K</option></select></label>
 ${field('张数', 'count', '1', false, 'type="number" min="1" max="600" required')}</div>
 ${field('出图时间（北京时间）', 'at', '', false, 'type="datetime-local" required')}<button>补录用量</button></form>
 <section class="panel stack"><h2>任务记录</h2>${data.tasks.map((t) => '<small>' + h(data.users.find((u) => u.id === t.actor)?.name) + ' · ' + h(t.action) + ' · ' + h(t.step) + '</small>').join('')}</section></section>
 <aside class="stack">${data.groups
   .map(
     (
       g,
     ) => `<form class="panel stack" data-op="group" data-id="${g.id}"><h2>${h(g.label)} · ${g.profile ? '发布账号' : '待绑定'}</h2>
 ${Object.entries({
   label: '分组名称',
   profile: '浏览器资料名称',
   dy: '抖音昵称',
   dyHome: '抖音主页完整链接',
   yt: 'YouTube 频道名称',
   channel: 'YouTube 频道 ID',
 })
   .map(([k, v]) => field(v, k, g[k]))
   .join('')}<small>YouTube 主页由频道 ID 自动生成。抖音请粘贴作者主页地址。</small><button>保存绑定</button>${accountLinks(g)}</form>`,
   )
   .join('')}</aside></div>`;
}
function render() {
  const who = $('#who'),
    nav = $('#nav');
  if (!data) {
    who.textContent = '';
    nav.textContent = '';
    modal.close();
    app.innerHTML = `<section class="login"><img src="/sample.jpg" alt="绿场记板与瓷白小狗"><form class="stack" data-op="login"><span class="eyebrow">VIDEO MAKER　/　创作间</span><h1>从一个想法开始</h1><p class="sub">创作图片和短片，审片后直接发布。</p><label class="field">个人登录码<input type="password" name="code" autocomplete="current-password" placeholder="输入管理员分配的登录码" required></label><button class="primary">进入工作台 →</button></form></section>`;
    return;
  }
  const user = data.me,
    owner = user.id === 'admin',
    hash = page();
  who.innerHTML = '<span>' + h(user.name) + '</span>' + action('logout', '退出', 'quiet small');
  nav.innerHTML = Object.entries({
    '': '创作台',
    library: '作品库',
    guide: '提示词手册',
    ...(user.groups.includes('puff') ? { ops: '泡芙运营' } : {}),
    ...(!owner && user.groups.length ? { accounts: '发布账号' } : {}),
    ...(owner ? { admin: '账号管理' } : {}),
  })
    .map(
      ([k, v]) =>
        '<a class="' +
        (k === (item() ? 'library' : hash) ? 'active' : '') +
        '" href="#' +
        k +
        '">' +
        v +
        '</a>',
    )
    .join('');
  if(hash==='accounts') {
    app.innerHTML='<h1>发布账号</h1><div class="stack">'+data.groups.map(g=>'<section class="panel stack"><h2>'+h(g.label)+'</h2>'+(accountLinks(g)||'<small>待管理员绑定</small>')+'</section>').join('')+'</div>';
    return;
  }
  if (hash === 'guide') {
    app.innerHTML =
      '<section class="stack"><h1>提示词参考手册</h1><div id="guide-root" class="stack"><p class="running">读取手册</p></div></section>';
    import('./guide.js')
      .then(({ showGuide }) => {
        if (page() === 'guide')
          return showGuide({
            app,
            h,
            toast,
            insert: (term) => {
              topic = topic ? topic.trimEnd() + '，' + term : term;
            },
          });
      })
      .catch(() => toast('请刷新后重试'));
    return;
  }
  if (hash === 'ops' && user.groups.includes('puff')) {
    app.innerHTML =
      '<section class="stack"><h1>泡芙运营</h1><div id="ops" class="stack"><p class="running">读取运营记录</p></div></section>';
    import('./ops.js')
      .then(({ showOps }) => {
        if ($('#ops'))
          return showOps({
            app,
            h,
            api,
            time,
            seed: (s) => {
              opsSeed = s;
              mode = 'puff';
              topic = s.idea;
              frame = upload = '';
              location.hash = '';
            },
          });
      })
      .catch(() => toast('请刷新后重试'));
    return;
  }
  app.innerHTML = item()
    ? detail(item())
    : hash === 'admin' && owner
      ? admin()
      : ['library', 'archive'].includes(hash)
        ? '<div class="spread"><h1>' +
          (hash === 'library' ? '作品库' : '已归档') +
          '</h1><div class="flex">' +
          (hash === 'library'
            ? '<a class="sub" href="#archive">已归档</a>'
            : '<a class="sub" href="#library">作品库</a>') +
          '<a class="btn primary" href="#">＋ 新建</a></div></div>' +
          list()
        : home();
  if($('#shots'))track($('#shots').closest('form'));
  if (focusTopic && $('#topic')) {
    focusTopic = false;
    const el = $('#topic');
    el.focus();
    el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }
}
function toggleReviewExpand(next) {
  reviewExpanded = typeof next === 'boolean' ? next : !reviewExpanded;
  const stage = $('.stage');
  if (stage) stage.classList.toggle('review-expanded', reviewExpanded);
  const btn = $('[data-act="toggleExpand"]');
  if (btn) btn.textContent = reviewExpanded ? '退出放大 (Esc)' : '放大审片 (F)';
}
function openNoteComposer(trackKey) {
  const i = item();
  if (!i || !i.completed || i.kind === 'image') return;
  const videos = Array.from(document.querySelectorAll('.review-panel video[data-player]'));
  if (!videos.length) return;
  const lastVid = lastReviewTrack ? videos.find((v) => v.dataset.player === lastReviewTrack) : null;
  const video =
    (trackKey && videos.find((v) => v.dataset.player === trackKey)) ||
    (lastVid && !lastVid.paused ? lastVid : null) ||
    videos.find((v) => !v.paused) ||
    lastVid ||
    videos[0];
  video.pause();
  const track = video.dataset.player || 'zh';
  const lang = video.dataset.lang || (track === 'en' ? 'en' : 'zh');
  lastReviewTrack = track;
  const t = Math.round((video.currentTime || 0) * 10) / 10;
  const matched = shotAtTime(i.plan?.shots, t, lang, i.cues);
  const composer = $('#note-composer');
  if (!composer) return;
  composer.hidden = false;
  composer.elements.time.value = String(t);
  composer.elements.track.value = track;
  composer.elements.note.value = '';
  composer.querySelectorAll('.note-tags .selected').forEach((el) => el.classList.remove('selected'));
  const badge = $('#note-badge');
  if (badge) {
    badge.textContent =
      '[' + trackLabel(track) + ' · ' + formatTimestamp(t) + (matched ? ' · ' + matched.label : '') + ']';
  }
  composer.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  composer.elements.note.focus();
}
document.addEventListener('play', (e) => {
  if (e.target?.matches?.('video[data-player]')) {
    lastReviewTrack = e.target.dataset.player;
    document.querySelectorAll('.review-panel video[data-player]').forEach((v) => {
      if (v !== e.target && !v.paused) v.pause();
    });
  }
}, true);
document.addEventListener('keydown', (e) => {
  if (modal.open || submitting || e.metaKey || e.ctrlKey || e.altKey) return;
  const active = document.activeElement;
  if (active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable)) {
    if (e.key === 'Escape' && active.closest('#note-composer')) {
      $('#note-composer').hidden = true;
      active.blur();
    }
    return;
  }
  const i = item();
  if (!i || i.kind === 'image' || !i.completed || i.pending || i.state === 'draft') return;
  if (e.key === 'f' || e.key === 'F') {
    e.preventDefault();
    toggleReviewExpand();
  } else if (e.key === 'Escape' && reviewExpanded) {
    e.preventDefault();
    toggleReviewExpand(false);
  } else if (e.key === 'm' || e.key === 'M') {
    e.preventDefault();
    openNoteComposer('');
  }
});
document.addEventListener('input', (e) => {
  if(e.target.closest('#shots'))track(e.target.closest('form'));
  if(e.target.closest('form[data-op="inspect"]'))autosave(data.me,item(),readEditorChanges());
  if (e.target.id === 'topic') {
    topic = e.target.value;
    const slot = $('#track-hint');
    if (slot) slot.innerHTML = renderTrackHint();
  }
  if (e.target.id === 'refNotes') refNotes = e.target.value;
});
document.addEventListener('change', async (e) => {
  const el = e.target,
    k = el.dataset.key;
  if (k) {
    settings[mode][k] = ['count', 'seconds'].includes(k) ? Number(el.value) : el.value;
    render();
  }
  if (el.id === 'frame') {
    frame = el.value;
    upload = '';
    render();
  }
  if (el.id === 'voice') {
    voice = el.value;
    render();
  }
  if (el.id === 'upload' && el.files[0]) {
    try {
      const img = await createImageBitmap(el.files[0]);
      const canvas = document.createElement('canvas'),
        factor = Math.min(1, 2560 / Math.max(img.width, img.height));
      canvas.width = Math.round(img.width * factor);
      canvas.height = Math.round(img.height * factor);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      img.close();
      const bytes = canvas.toDataURL('image/jpeg', 0.93).split(',')[1];
      if (!bytes || bytes.length > 5500000) throw Error();
      upload = bytes;
      frame = 'upload';
      render();
      toast('已选择图片，提交创意时上传');
    } catch {
      toast('图片无法读取或过大，请换一张图片');
    }
  }
  if (el.name === 'target') {
    const yt = el.value.endsWith(':yt'),
      p = item().plan,
      en = yt && p.puff;
    $('#preview').innerHTML = el.value
      ? `<div class="stack">${publicLink(el.selectedOptions[0].dataset.home,'打开账号主页')}<b>${h(en ? p.titleEn : p.title)}</b><p>${h(en ? p.copyEn : p.copy)}</p>${yt ? '<label class="field">是否专为儿童制作<select name="kids" required><option value="">请选择</option><option value="yes">是</option><option value="no">否</option></select></label>' : ''}</div>`
      : '';
  }
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || submitting) return;
  const a = b.dataset.act;
  if(a==='resetVideo'){settings[mode]={};render();return}
  if(a==='addTerm')return insertShotTerm(b,toast);
  if(['up','down','add','drop','average'].includes(a))return modifyShots(b,a);
  if (a === 'downloadMedia') {
    const current = item();
    if (!current?.completed) return;
    document.querySelectorAll('video[data-player]').forEach((video) => video.pause());
    return downloadMedia(modal, '/media/' + current.id + '/' + b.dataset.asset, b.textContent);
  }
  if(a==='exportStory'){
    const i=item(),p=i.plan,f=$('#shots')?.closest('form'),shots=f?readShots(f):p.shots;
    const title=f?f.elements.title.value:p.title;
    let t=0;
    const lines=shots.map((s,k)=>{
      const start=t;t+=s.duration;
      return [(k+1)+' · '+start.toFixed(1)+'–'+t.toFixed(1)+' 秒',s.camera,s.visual,s.sound,s.speaker,s.zh,s.en?s.en+' ('+s.enDuration+'s)':''].filter(Boolean).join('\n');
    });
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(['\uFEFF'+[title,line(i.params),...lines].join('\n\n')],{type:'text/plain;charset=utf-8'}));
    link.download='分镜-'+i.id+'.txt';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);return;
  }
  if(a==='editStory'||a==='testFrame'){
    const i=item();
    if(a==='testFrame'&&!confirm('试生成 1 张 1K 图片？占用免费张数，不扣视频积分。'))return;
    submitting=true;b.disabled=true;
    try{await api('action',{op:a,id:i.id,revision:i.plan.revision,ticket:i.review.ticket,confirm:true});await update(true);window.scrollTo(0,0)}
    catch(err){toast(err.message)}finally{submitting=false;b.disabled=false}
    return;
  }
  if (Object.hasOwn(types, a)) {
    mode = a;
    if (mode === 'cards' || mode === 'puff') frame = upload = '';
    render();
  }
  if (a === 'unseed') {
    opsSeed = null;
    render();
  }
  if (a === 'unframe') {
    frame = upload = '';
    render();
  }
  if (a === 'adjust') {
    upload = '';
    const i = item();
    mode = 'image';
    frame = i.id + ':' + b.dataset.index;
    settings.image = normalized('image', { ...i.params });
    topic = '';
    focusTopic = true;
    if (page()) location.hash = '';
    else render();
  }
  if (a === 'switchCards') {
    const raw = topic.trim();
    mode = 'cards';
    frame = upload = '';
    let trimmed = false;
    if (raw.length > 200) {
      const merged = refNotes ? raw + '\n\n' + refNotes : raw;
      if (merged.length > 1500) trimmed = true;
      refNotes = merged.slice(0, 1500);
      topic = raw.slice(0, 198).trim();
    }
    render();
    toast(trimmed ? '已切到「知识口播」· 0 点（参考素材已保留前 1500 字）' : '已切到「知识口播」· 本地渲染 0 点数');
    return;
  }
  if (a === 'toggleExpand') {
    toggleReviewExpand();
    return;
  }
  if (a === 'markTime') {
    openNoteComposer(b.dataset.player || '');
    return;
  }
  if (a === 'cancelNote') {
    const composer = $('#note-composer');
    if (composer) composer.hidden = true;
    return;
  }
  if (a === 'toggleTag') {
    b.classList.toggle('selected');
    return;
  }
  if (a === 'seekNote') {
    const track = b.dataset.track || '';
    const t = Number(b.dataset.time || 0);
    const video =
      document.querySelector('.review-panel video[data-player="' + track + '"]') ||
      document.querySelector('.review-panel video');
    if (video) {
      video.currentTime = t;
      video.pause();
      lastReviewTrack = video.dataset.player || track;
      video.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
    return;
  }
  if (a === 'delNote') {
    const i = item();
    submitting = true;
    b.disabled = true;
    try {
      const res = await api('action', { op: 'annotate', id: i.id, mode: 'delete', noteId: b.dataset.noteId });
      i.annotations = res.annotations || [];
      const countEl = $('#note-count');
      if (countEl) countEl.textContent = '审片标注（' + i.annotations.length + '）';
      const bodyEl = $('#review-notes-body');
      if (bodyEl) bodyEl.innerHTML = reviewNotesBody(i);
      toast('已删除标注');
    } catch (err) {
      toast(err.message);
    } finally {
      submitting = false;
      b.disabled = false;
    }
    return;
  }
  if (a === 'reviseByNotes' || a === 'undoStory') {
    const i = item();
    const changes = readEditorChanges();
    if (a === 'undoStory' && isEditorDirty(i.plan, changes) && !confirm('当前表单有未保存的手动修改，确定撤回到上一版分镜吗？')) return;
    submitting = true;
    b.disabled = true;
    const prevText = b.textContent;
    b.textContent = a === 'undoStory' ? '正在撤回…' : 'AI 导演正在按标注修改…';
    try {
      await api(
        'action',
        a === 'undoStory'
          ? { op: 'undoStory', id: i.id, revision: i.plan.revision }
          : { op: 'reviseStory', id: i.id, revision: i.plan.revision, instruction: '', useNotes: true, ...(changes ? { changes } : {}) },
      );
      clearEdits(data.me,i);
      await update(true);
      toast(a === 'undoStory' ? '已撤回上一版分镜' : 'AI 导演已按标注更新分镜，可随时撤回');
    } catch (err) {
      toast(err.message);
    } finally {
      submitting = false;
      b.disabled = false;
      b.textContent = prevText;
    }
    return;
  }
  if (a === 'sample') {
    topic = examples[mode];
    $('#topic').value = topic;
    const slot = $('#track-hint');
    if (slot) slot.innerHTML = renderTrackHint();
    $('#topic').focus();
  }
  if (a === 'reuse' || a === 'again') {
    upload = '';
    const i = item();
    mode = a === 'reuse' ? 'clip' : i.kind;
    frame = a === 'reuse' ? i.id + ':' + b.dataset.index : '';
    if (a === 'again') settings[mode] = { ...i.params };
    else
      settings.clip = {
        ...settings.clip,
        source: '帧',
        ratio: i.outputs[b.dataset.index].width > i.outputs[b.dataset.index].height ? '16:9' : '9:16',
      };
    topic = a === 'again' ? i.plan?.topic || i.title : '';
    location.hash = '';
  }
  if (a === 'archive') {
    try {
      const i = item();
      await api('action', { op: 'archive', id: i.id, archived: !i.archived });
      location.hash = 'library';
      await update(true);
      toast(i.archived ? '已恢复' : '已归档，原文件仍保留');
    } catch (err) {
      toast(err.message);
    }
  }
  if (a === 'refresh' || a === 'refreshGrok' || a === 'logout') {
    b.disabled = true;
    try {
      if (a !== 'logout') {
        await api('action', { op:a });
        await update(true);
        toast('已同步');
      } else {
        await api('logout', {});
        logoutEdits();
        opsSeed = null;
        refNotes = '';
        reviewExpanded = false;
        data = null;
        topic = frame = upload = '';
        settings = {};
        mode = 'image';
        location.hash = '';
        render();
      }
    } catch (e) {
      toast(e.message);
    } finally {
      b.disabled = false;
    }
  }
  if (a === 'close') {
    modal.close();
    modal.innerHTML = '';
  }
});
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (submitting) return;
  const f = e.target,
    op = f.dataset.op,
    fd = new FormData(f),
    v = Object.fromEntries(fd),
    i = item();
  const b = { op, id: f.dataset.id || i?.id, ...v };
  if (op === 'create') {
    const [ref, index] = frame.split(':');
    Object.assign(b, {
      op: mode==='image'?'image':'draft',
      mode,
      params: settings[mode],
      notes: [mode === 'puff' && opsSeed ? '创作参考，保留原创，避免重复已有情节。' + opsSeed.notes : '', refNotes.trim()].filter(Boolean).join('\n\n').slice(0, 1500),
      voice,
      upload,
      frame: ref !== 'puff' && !upload ? ref : '',
      index: Number(index || 0),
      character: ref === 'puff',
    });
  }
  if (op === 'record') {
    b.at = Date.parse(v.at + ':00+08:00');
    b.count = Number(v.count);
    if (!confirm('补录 ' + v.at + ' 出图 ' + b.count + ' 张 ' + b.size + '？')) return;
  }
  if (op === 'grant' || op === 'invite') {
    b.groups = fd.getAll('groups');
    b.disabled = v.disabled === 'yes';
  }
  if(op==='inspect'){
    b.op=e.submitter?.value==='saveStory'?'saveStory':'inspect';
    b.changes={title:v.title,copy:v.copy,titleEn:v.titleEn,copyEn:v.copyEn,shots:readShots(f)};
    b.revision=i.plan.revision;
  }
  if(op==='make'){
    if(!v.checkStory)return toast('请先核对画面、台词、时长和用量');
    const r=i.review;
    b.revision=i.plan.revision;b.credits=r.credits;b.ticket=r.ticket;b.confirm=true;
    if(r.grokRuns){
      if(!confirm('确认使用 Grok 网页订阅生成视频？预计提交 '+r.grokRuns+' 次，不消耗 Flow 点数。'+(i.plan.mode==='dub'?'另计配音用量。':'')))return;
      b.grokRuns=r.grokRuns;
    }
    if(r.credits&&!confirm('确认向 Flow 提交 '+r.count+' 条视频？最多消耗 '+r.credits+' 点。'+(i.plan.mode==='dub'?'另计配音用量。':'')))return;
  }
  if (op === 'resume') {
    const r=i.recovery;
    if(!r || !confirm('继续这版分镜？'+(r.grokRuns?'使用 Grok 网页 '+r.grokRuns+' 次。':'最多消耗 '+r.credits+' 个 Flow 点数。')+(i.plan.mode==='dub'?'缺少的录音会使用配音额度。':'')))return;
    Object.assign(b,{resume:r,credits:r.credits,grokRuns:r.grokRuns,revision:i.plan.revision,confirm:true});
  }
  if (op === 'annotate') {
    b.mode = 'add';
    b.time = Number(v.time || 0);
    b.track = v.track || 'zh';
    b.tags = Array.from(f.querySelectorAll('.note-tags .selected'), (el) => el.dataset.tag).filter(Boolean);
    b.note = String(v.note || '').trim();
    if (!b.tags.length && !b.note) return toast('请选择问题标签或填写说明');
  }
  if (op === 'reviseFromReview') {
    b.aiRevise = v.aiRevise === 'yes';
  }
  if (op === 'reviseStory') {
    b.revision = i.plan.revision;
    b.instruction = String(v.instruction || '').trim();
    if (!b.instruction) return toast('请填写修改意见');
    const changes = readEditorChanges();
    if (changes) b.changes = changes;
  }
  if (op === 'approve') {
    b.heard = fd.getAll('heard');
    b.pick = Number(v.pick);
    b.confirm = true;
  }
  if (op === 'publish') {
    [b.group, b.platform] = v.target.split(':');
    const option=f.elements.target.selectedOptions[0];
    b.name=option.dataset.name;
    b.binding=option.dataset.binding;
    b.kids = v.kids === 'yes';
    if (!confirm('确认公开发布到 ' + (b.platform === 'yt' ? 'YouTube' : '抖音') + '「' + option.textContent + '」？'))
      return;
    b.confirm = true;
  }
  submitting = true;
  const button = e.submitter||f.querySelector('button:not([type=button])'),
    caption = button.textContent;
  button.disabled = true;
  button.textContent = b.op === 'draft' ? '正在创作分镜…' : b.op === 'reviseStory' ? 'AI 导演正在修改…' : b.op === 'reviseFromReview' && b.aiRevise ? 'AI 导演正在按标注修改…' : '处理中…';
  try {
    const r = await api(op === 'login' ? 'login' : 'action', b);
    if(['saveStory','inspect','reviseStory'].includes(b.op))clearEdits(data.me,i);
    if(b.op==='saveStory')toast('草稿已保存到作品库');
    if(b.op==='annotate'){
      if(i && r.annotations) i.annotations = r.annotations;
      const composer = $('#note-composer');
      if (composer) composer.hidden = true;
      const countEl = $('#note-count');
      if (countEl && i) countEl.textContent = '审片标注（' + (i.annotations?.length || 0) + '）';
      const bodyEl = $('#review-notes-body');
      if (bodyEl && i) bodyEl.innerHTML = reviewNotesBody(i);
      toast('已保存审片标注');
      return;
    }
    if(b.op==='reviseStory')toast('AI 导演已更新分镜，可随时点「撤回上版」');
    if(b.op==='reviseFromReview')toast(r.warning || (r.aiRevised ? '已按标注生成修改版分镜' : '已新建修改版草稿'));
    if(['inspect','make'].includes(b.op))window.scrollTo(0,0);
    if (r.id && !['annotate', 'reviseStory', 'saveStory'].includes(b.op)) {
      opsSeed = null;
      refNotes = '';
      topic = frame = upload = '';
      location.hash = r.id;
    }
    if (op === 'login' && !page()) location.hash = '';
    await update(true);
    if (r.code) {
      modal.innerHTML =
        '<div class="stack"><h2>成员登录码</h2><p>请私下保存并转交本人。关闭后无法再次查看。</p><input aria-label="登录码" readonly value="' +
        h(r.code) +
        '">' +
        action('close', '已保存', 'primary') +
        '</div>';
      modal.showModal();
    } else if (['group', 'grant', 'record'].includes(op)) toast('已保存');
  } catch (e) {
    toast(e.message);
  } finally {
    submitting = false;
    button.disabled = false;
    button.textContent = caption;
  }
});
window.addEventListener('hashchange', () => {
  reviewExpanded = false;
  lastReviewTrack = '';
  window.scrollTo(0, 0);
  render();
});
app.addEventListener(
  'error',
  (event) => {
    const img = event.target;
    if (img.dataset?.original) {
      const original = img.dataset.original;
      delete img.dataset.original;
      img.src = original;
    }
  },
  true,
);
const initial = $('#initial');
if (initial) {
  data = JSON.parse(initial.textContent);
  initial.remove();
  lastUpdate = Date.now();
  render();
} else await update(true);
setInterval(() => {
  if (
    data &&
    !document.hidden &&
    !submitting &&
    !modal.open &&
    (item()?.pending || item()?.error || (item()?.review && item()?.testId && data.items.find(x=>x.id===item().testId)?.pending) || !page() || page() === 'library') &&
    (data.items.some((i) => i.pending) || Date.now() - lastUpdate > 55000)
  )
    update();
}, 5000);
