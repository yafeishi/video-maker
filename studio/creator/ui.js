import { sample } from './reference.js';
const $ = (s) => document.querySelector(s);
const main = $('#main'),
  modal = $('#modal');
const h = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const paths = {
  paw: '<ellipse cx="5" cy="10" rx="2" ry="3"/><ellipse cx="10" cy="6" rx="2" ry="3"/><ellipse cx="16" cy="6" rx="2" ry="3"/><ellipse cx="20" cy="11" rx="2" ry="3"/><path d="M6 19c0-3 4-7 6-7s6 4 6 7c0 4-4 1-6 1s-6 3-6-1Z"/>',
  bulb: '<path d="M9 18c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9zM10 22h4"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 3v18M17 3v18M3 8h4m10 0h4M3 16h4m10 0h4M7 12h10"/>',
  spark: '<path d="M10 4Q11 13 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 1v7m-3.5-3.5h7"/>',
  settings:
    '<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>',
  play: '<path d="M7 4v16l13-8Z" fill="currentColor"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  reload: '<path d="M4 11a8 8 0 1 1 1 5M4 5v6h6"/>',
  folder: '<path d="M3 18V5h6l3 3h9v11H3Z"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="3"/><path d="M4 15H3V3h12v1"/>',
  pen: '<path d="m3 21 5-1L21 7l-4-4L4 16zM14 6l4 4"/>',
};
const icon = (id) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[id]}</svg>`;
const modes = { sync: 'Flow 同期声', dub: '固定声线', cards: '知识口播', footage: '素材剪辑' };
const steps = {
  remix_pending_review: '待审脚本',
  remix_approved: '制作中',
  remix_rejected: '待改稿',
  render_done: '待审成片',
  publish_approved: '已确认交付',
};
const media = (asset, day = '') => '/api/creator/media?' + new URLSearchParams({ asset, day });
const api = async (route, body) => {
  const res = await fetch(
    '/api/' + route,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
};
let timer,
  info = { daily: [], refs: [] },
  projects = [],
  draftPlan,
  runId = 0;
let prefs = { mode: 'sync', seconds: 10, topic: '', audience: '', notes: '', platform: '抖音' };
const puff = (mode) => ['sync', 'dub'].includes(mode);
function toast(text) {
  const n = $('#notice');
  n.textContent = text;
  n.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (n.hidden = true), 5200);
}
function bind(id, fn) {
  const button = $('#' + id);
  if (!button) return;
  button.onclick = async () => {
    button.disabled = true;
    try {
      await fn(button);
    } catch (e) {
      toast(e.message);
    } finally {
      if (!button.dataset.busy) button.disabled = false;
    }
  };
}
function dialog(title, html) {
  modal.innerHTML = `<div class="stack"><div class="spread"><h2>${h(title)}</h2><button class="quiet" id="close" aria-label="关闭">✕</button></div>${html}</div>`;
  $('#close').onclick = () => modal.close();
  modal.onclose = () => modal.replaceChildren();
  modal.showModal();
}
function options(items, val) {
  return items
    .map((i) => {
      const [k, v] = Array.isArray(i) ? i : [i, i];
      return `<option value="${h(k)}" ${String(k) === String(val) ? 'selected' : ''}>${h(v)}</option>`;
    })
    .join('');
}
function field(id, label, value, rows = 0, more = '') {
  return `<label class="field">${label}${rows ? `<textarea id="${id}" rows="${rows}" ${more}>${h(value)}</textarea>` : `<input id="${id}" value="${h(value)}" ${more}>`}</label>`;
}
function filmList(list) {
  if (!list.length) return '<p class="sub section">没有符合条件的项目</p>';
  return `<div class="projects">${list
    .map((p) => {
      const tag =
        steps[p.task.pipeline?.state] || (p.creator ? '草稿' : p.task.saved ? p.task.stage : '未标记');
      const target = p.creator ? '#project/' + p.path : '/studio/#' + p.path;
      return `<a class="project" href="${h(target)}"><div class="thumb">${p.poster ? `<img loading="lazy" src="${h(p.poster)}" alt="">` : `<span class="placeholder">${h(p.title)}</span>`}<span class="pill">${h(tag)}</span></div>
      <h3>${h(p.title)}</h3><small>${modes[p.creator] || (p.filmKind === 'footage' ? '素材剪辑' : '代码动画')}　·　${p.creator ? '竖屏 9:16' : h(p.name)}</small></a>`;
    })
    .join('')}</div>`;
}
function home(library) {
  if (library) {
    main.innerHTML = `<div class="spread"><h1>作品库</h1><a class="btn primary" href="#">＋ 新建短片</a></div>
      <div class="row section"><input id="search" type="search" aria-label="搜索作品" placeholder="搜索片名或工程名"><select id="state" aria-label="审批状态">${options(['全部项目', '待审脚本', '制作中', '待改稿', '待审成片', '已确认交付', '草稿'])}</select></div><div id="results"></div>`;
    const update = () =>
      ($('#results').innerHTML = filmList(
        projects.filter(
          (p) =>
            (p.title + p.name).toLowerCase().includes($('#search').value.trim().toLowerCase()) &&
            (!$('#state').selectedIndex ||
              (steps[p.task.pipeline?.state] || (p.creator ? '草稿' : '')) === $('#state').value),
        ),
      ));
    $('#search').oninput = $('#state').onchange = update;
    return update();
  }
  const day = info.daily[0],
    isPuff = puff(prefs.mode);
  const choices = isPuff ? [8, 10, 15] : [15, 30, 45, 60];
  const examples = isPuff
    ? [
        '泡芙守着空碗，说自己是在给晚饭占座',
        '爸爸问谁给沙发挖了个洞，泡芙指向扫地机器人',
        '爸爸做平板支撑让泡芙计时，泡芙以为他在学趴窝',
      ]
    : ['用两只袜子讲清楚奇数和偶数', '雨后为什么会出现彩虹？', '用三个镜头讲咖啡豆变成拿铁的过程'];
  main.innerHTML = `<h1>创作台</h1>
  <section class="hero"><div class="composer">
    <div class="modes">${[
      ['sync', 'paw', '泡芙日更'],
      ['cards', 'bulb', '知识口播'],
      ['footage', 'film', '素材剪辑'],
    ]
      .map(
        ([key, i, name]) =>
          `<button id="${key}" class="${prefs.mode === key || (key === 'sync' && isPuff) ? 'selected' : ''}">${icon(i)}${name}</button>`,
      )
      .join('')}</div>
    <textarea maxlength="200" id="topic" aria-label="选题" placeholder="${isPuff ? '今天泡芙又做了什么？写下一个场景或一句对白…' : prefs.mode === 'cards' ? '想给观众讲清楚什么问题？' : '描述你的竖屏原片和希望保留的故事…'}">${h(prefs.topic)}</textarea>
    <div class="spread"><button class="quiet example" id="idea">${icon('reload')} 换个灵感</button><span class="count" id="count">${prefs.topic.length} / 200</span></div>
    <div class="bottom">
    <select id="mode" aria-label="${isPuff ? '声音方案' : '首发平台'}">${options(
      isPuff
        ? [
            ['sync', 'Flow 同期声'],
            ['dub', 'MiniMax 配音'],
          ]
        : ['抖音', '小红书', '视频号', 'X'],
      isPuff ? prefs.mode : prefs.platform,
    )}</select>
    <select id="time" aria-label="目标时长">${options(
      choices.map((t) => [t, t + ' 秒']),
      prefs.seconds,
    )}</select>
    <button class="settings" id="settings" title="受众与参考拆解" aria-label="受众与参考拆解">${icon('settings')}<span>对标</span>${prefs.notes || prefs.audience ? '<i></i>' : ''}</button>
    <button class="quiet push" id="write">手写分镜</button>
    <button class="primary" id="generate">${icon('spark')}生成分镜</button></div></div>
    <div class="spotlight">
    ${day?.cover || info.refs.includes('puff') ? `<img src="${day?.cover ? media('cover', day.id) : media('puff')}" alt="泡芙">` : ''}
    <span class="pill">${icon('film')}${day ? '近期成片' : '角色专栏'}</span>
    <div class="spread"><div><h2>泡芙日更</h2><small>${day ? day.id.slice(0, 2) + ' 月 ' + day.id.slice(2) + ' 日　·　中英双版' : '抖音中文  /  YouTube Shorts 英文'}</small></div>
    ${day ? `<button class="circle" id="watch" aria-label="播放近期成片">${icon('play')}</button>` : ''}</div></div>
  </section>
  <div class="spread"><h2>最近项目 <small>${projects.length}</small></h2><a class="btn quiet" href="#library">全部作品 ${icon('arrow')}</a></div>
  ${filmList(projects.slice(0, 6))}`;
  bind('watch', () => {
    dialog(
      '泡芙日更 · 本地成片',
      `<video id="daily" controls autoplay playsinline src="${media('zh', day.id)}"></video>
      <div class="row"><select id="date" aria-label="日期">${options(
        info.daily.map((x) => x.id),
        day.id,
      )}</select><select id="lang" aria-label="语言">${options([
        ['zh', '抖音 · 中文'],
        ['en', 'YouTube · 英文'],
      ])}</select></div>`,
    );
    $('#lang').onchange = $('#date').onchange = () =>
      ($('#daily').src = media($('#lang').value, $('#date').value));
  });
  $('#topic').oninput = (e) => {
    prefs.topic = e.target.value;
    $('#count').textContent = prefs.topic.length + ' / 200';
  };
  $('#mode').onchange = (e) => (prefs[isPuff ? 'mode' : 'platform'] = e.target.value);
  $('#time').onchange = (e) => (prefs.seconds = +e.target.value);
  for (const key of ['sync', 'cards', 'footage'])
    bind(key, () => {
      if ((key === 'sync' && isPuff) || key === prefs.mode) return;
      if (puff(key) !== isPuff) prefs.seconds = puff(key) ? 10 : 30;
      prefs.mode = key;
      home();
    });
  bind('settings', () => {
    dialog(
      '创作要求',
      field('audience', '给谁看', prefs.audience, 0, 'maxlength="120"') +
        field('notes', '参考拆解、事实依据或风格要求', prefs.notes, 5, 'maxlength="1500"') +
        '<p class="hint">生成分镜会把选题和这些文字发给当前模型。参考链接仅作记录，不自动抓取视频。</p>' +
        (info.vision
          ? '<label class="field">对标视频 · 可选，本地抽帧<input type="file" id="reference" accept="video/*"></label><div class="stack" id="sample"></div>'
          : '') +
        '<button class="primary" id="apply">应用</button>',
    );
    if ($('#reference'))
      $('#reference').onchange = async (e) => {
        const file = e.target.files[0],
          box = $('#sample');
        if (!file) return;
        box.textContent = '正在本地抽帧…';
        try {
          const frames = await sample(file);
          if (!box.isConnected || e.target.files[0] !== file) return;
          box.innerHTML =
            '<img class="sheet" alt="八格预览"><button id="analyze">仅发送这八帧给模型拆解</button><small id="feedback"></small>';
          box.querySelector('img').src = frames.image;
          bind('analyze', async (btn) => {
            const note = $('#notes'),
              status = $('#feedback');
            status.textContent = '正在拆解首帧、节奏与可借鉴结构…';
            try {
              const result = await api('creator/analyze', frames);
              const next = [note.value, result.response].filter(Boolean).join('\n');
              note.value = next.slice(0, 1500);
              status.textContent =
                next.length > 1500 ? '已截至 1500 字，请核对。' : '已填入拆解，请核对后应用。';
            } catch (err) {
              status.textContent = err.message;
            }
          });
        } catch (err) {
          box.textContent = err.message;
        }
      };
    bind('apply', () => {
      prefs.audience = $('#audience').value;
      prefs.notes = $('#notes').value;
      modal.close();
      home();
    });
  });
  bind('idea', () => {
    $('#topic').value = examples[(examples.indexOf(prefs.topic) + 1) % examples.length];
    $('#topic').dispatchEvent(new Event('input'));
  });
  for (const id of ['generate', 'write'])
    bind(id, async (button) => {
      if (!prefs.topic.trim()) {
        $('#topic').focus();
        throw new Error('请先写一个选题，或试试「换个灵感」');
      }
      if (id === 'generate') {
        const old = button.innerHTML;
        button.innerHTML = '<span class="running">构思中…</span>';
        const initial = JSON.stringify(prefs);
        try {
          const plan = await api('creator/draft', prefs);
          if (!button.isConnected || JSON.stringify(prefs) !== initial)
            return toast('选题发生变化，未覆盖当前内容');
          draftPlan = plan;
        } finally {
          button.innerHTML = old;
        }
      } else {
        const n = isPuff ? 4 : Math.ceil(prefs.seconds / 5);
        draftPlan = {
          ...prefs,
          puff: isPuff,
          title: prefs.topic.slice(0, 16),
          shots: Array.from({ length: n }, (_, i) => ({
            speaker: isPuff ? (i % 2 ? '泡芙' : '爸爸') : '旁白',
            duration: prefs.seconds / n,
            zh: '',
            en: '',
            visual: '',
          })),
        };
      }
      location.hash = 'draft';
    });
}

function promptFor(p, lang) {
  let t = 0;
  const lines = p.shots.map((s) => {
    const start = t;
    t += lang === 'en' ? (s.enDuration ?? s.duration) : s.duration;
    const who =
      s.speaker === '泡芙' ? 'Puff @Leda' : s.speaker === '爸爸' ? 'Dad off-camera @Achird' : 'Narrator';
    return `${+start.toFixed(2)}–${+t.toFixed(2)}s ${s.visual} ${who}: "${s[lang]}"`;
  });
  if (lang === 'frame')
    return (
      'Single vertical 9:16 opening frame. Match the V5.2 seated Puff reference exactly: petite real white female Bichon with brushed ears, round naturally open eyes, short muzzle, compact paws. No extra accessories, no text or watermark. Dad stays out of frame. First action already visible. ' +
      p.shots[0].visual
    );
  return [
    `Vertical 9:16, ${p.seconds}s. ${p.puff ? 'Use the approved seated Puff V5.2 reference. Small photoreal white female Bichon, natural open round eyes, drooping ears, slender legs. Start on her face. No identity drift. Keep Dad off camera.' : ''}`,
    p.mode === 'dub'
      ? 'Silent clean plate. Mouth movement only for the assigned lines. No human speech.'
      : `Spoken dialogue only in ${lang === 'zh' ? 'Mandarin Chinese' : 'English'}. Subtle natural mouth movement in sync with each line, closed mouth between lines.`,
    ...lines,
    'No on-screen text, captions, watermark or music.',
  ].join('\n');
}
function editor(plan, locked = false) {
  const p = plan;
  const title =
    field('title', '封面标题', p.title, 0, 'maxlength="50"') +
    (p.puff ? field('titleEn', '英文标题', p.titleEn) : '');
  return `<div class="panel stack"><div class="spread"><h2>脚本与分镜</h2><span id="total" class="sub"></span></div>
  <div class="${p.puff ? 'fields' : ''}">${title}</div>
  <div id="shots">${p.shots
    .map(
      (s, i) => `<section class="shot"><div class="row"><b>${String(i + 1).padStart(2, '0')}</b>
    ${p.puff ? `<select id="speaker${i}" aria-label="说话角色">${options(['爸爸', '泡芙'], s.speaker)}</select>` : '旁白'}
    ${p.puff ? '<small>中</small>' : ''}<input aria-label="时长"  type="number" id="duration${i}" value="${h(s.duration)}" min=".5" step=".1">秒
    ${p.puff ? `<small>英</small><input aria-label="英文时长" type="number" id="enDuration${i}" value="${s.enDuration === s.duration ? '' : h(s.enDuration)}" placeholder="${h(s.duration)}" min=".5" step=".1">秒` : ''}
    ${locked ? '' : `<button class="quiet push" title="上移" id="up${i}">↑</button><button class="quiet" title="下移" id="down${i}">↓</button><button class="quiet" title="删除" id="del${i}">✕</button>`}</div>
    ${field('visual' + i, '画面指令', s.visual, 2)}<div class="${p.puff ? 'fields' : ''}">${field('zh' + i, '中文台词', s.zh, 2)}${p.puff ? field('en' + i, '英文台词', s.en, 2) : ''}</div>
  </section>`,
    )
    .join('')}
  ${locked ? '' : '<button id="add" class="small">＋ 添加分镜</button>'}</div>
  <h2>发布文案</h2>${field('copy', p.puff ? '抖音' : h(p.platform), p.copy, 4)}${p.puff ? field('copyEn', 'YouTube Shorts', p.copyEn, 4) : ''}</div>`;
}
function capture(p) {
  for (const k of ['title', 'titleEn', 'copy', 'copyEn']) if ($('#' + k)) p[k] = $('#' + k).value;
  p.shots.forEach((s, i) => {
    for (const k of ['speaker', 'zh', 'en', 'visual']) if ($('#' + k + i)) s[k] = $('#' + k + i).value;
    s.duration = +$('#duration' + i).value;
    if (p.puff) {
      const input = $('#enDuration' + i);
      input.placeholder = s.duration;
      s.enDuration = input.value === '' ? s.duration : Number(input.value);
    }
  });
  const total = p.shots.reduce((n, s) => n + s.duration, 0);
  const totalEn = p.puff ? p.shots.reduce((n, s) => n + s.enDuration, 0) : total;
  $('#total').textContent =
    (p.puff ? '中 ' + total.toFixed(1) + ' · 英 ' + totalEn.toFixed(1) : total.toFixed(1)) +
    ' / ' +
    p.seconds +
    ' 秒';
  $('#total').className =
    Math.max(Math.abs(total - p.seconds), Math.abs(totalEn - p.seconds)) > 0.05 ? 'warn' : 'sub';
  $('#rhythm').textContent = p.shots
    .map((s, i) =>
      [...s.zh].length > s.duration * 5.5 || (p.puff && s.en.trim().split(/\s+/).length > s.enDuration * 3.2)
        ? i + 1
        : 0,
    )
    .filter(Boolean)
    .join('、');
  if ($('#rhythm').textContent)
    $('#rhythm').textContent = '第 ' + $('#rhythm').textContent + ' 段台词可能过密，建议读一遍再定时。';
}
function delivery(p, data, path) {
  const base = '/' + path + '/out/',
    name = path.split('/')[1];
  return `<div class="stack">${Object.entries(data.qa)
    .map(([lang, qa]) => {
      const file = base + name + (lang === 'en' ? '-en' : '');
      return `<section class="panel stack"><div class="spread"><h2>${lang === 'zh' ? (p.puff ? '抖音' : '首发') + ' · 中文' : 'YouTube Shorts · 英文'}</h2><small>${qa.duration} 秒　峰值 ${qa.peakDb} dB</small></div>
      <video controls playsinline preload="metadata" src="${file}.mp4"></video>
      <div class="flex"><a class="btn small" download href="${file}.mp4">下载 MP4</a><a class="btn small" download href="${file}.srt">字幕 SRT</a><a class="btn small" download href="${base + lang}.wav">回听音轨</a></div>
      <details><summary>原台词与本机转写</summary><div class="stack"><p>${h(p.shots.map((s) => s.speaker + ' · ' + s[lang]).join('\n'))}</p>
      <p class="sub">${h(qa.transcript?.map((s) => s.start.toFixed(1) + 's　' + s.text).join('\n') || '无转写结果，请手动回听')}</p></div></details>
      <img class="sheet" alt="成片八帧对照" src="${base + lang}-sheet.jpg">
      ${info.vision ? `<button class="small" id="vision${lang}">发送八帧与画面说明给模型初审</button><p class="sub" id="critique${lang}"></p>` : ''}
      ${data.task.pipeline.state === 'render_done' ? `<label class="row"><input type="checkbox" id="heard${lang}">我已回听本版，确认${p.puff ? '泡芙本人发声、形象、口型和' : '声音与'}字幕</label>` : ''}</section>`;
    })
    .join('')}</div>`;
}
function work(data, path) {
  const p = data.plan,
    task = data.task || {},
    state = task.pipeline?.state;
  const editing = !state || state === 'remix_rejected',
    ready = state === 'remix_approved';
  const review = state === 'render_done',
    approved = state === 'publish_approved';
  const langs = p.mode === 'sync' ? ['zh', 'en'] : p.mode === 'cards' ? [] : ['zh'];
  const base = { path, revision: p.revision, gateTime: task.pipeline?.updatedAt };
  const send = async (route, more = {}) => api('creator/' + route, { ...base, ...more });
  const copyBtn = (id, text) => `<button class="small" id="${id}">${icon('copy')}${text}</button>`;
  const choice = {
    sync: 'Flow 分别制作两条无字幕竖屏原片，保留各版同期声。',
    dub: '一条无字底片，原声将被替换。MiniMax 配音使用泡芙 lovely_girl 和中英文爸爸声线。',
    cards: '按台词生成竖屏字卡和旁白。Mac 使用本机婷婷，其他系统使用 Edge TTS。画面指令供后续精剪参考。',
    footage: '导入一条带原声的无字幕竖屏原片。按分镜时间叠加标题与字幕，多素材剪辑可用制作工具。',
  };
  main.innerHTML = `<div class="spread"><a class="sub" href="#">← 创作台</a><span class="accent">${steps[state] || '编辑草稿'}</span></div>
    <h1 style="margin-top:16px">${h(p.title || p.topic)}</h1>
    <div class="stage">${data.qa ? delivery(p, data, path) : editor(p, !editing)}
    <div class="stack side">
    <div class="panel stack"><h2>${modes[p.mode]} <small>9:16　·　${p.seconds} 秒</small></h2>
    <p>${h(p.topic)}</p><p class="hint">${choice[p.mode]}</p>
    ${p.audience || p.notes ? `<details><summary>受众与参考</summary><p class="hint">${h([p.audience, p.notes].filter(Boolean).join('\n'))}</p></details>` : ''}
    ${p.puff ? `<div class="refs">${info.refs.map((key) => `<a target="_blank" href="${media(key)}"><img alt="角色参考图" src="${media(key)}"><small>${{ puff: '泡芙 V5.2', dad: '爸爸 V3.1', angles: '三视图' }[key]}</small></a>`).join('')}</div>` : ''}
    ${data.qa ? '' : '<span class="warn" id="rhythm"></span>'}
    ${task.notes ? `<p class="warn">${h(task.notes)}</p>` : ''}
    ${editing ? '<div class="flex"><button id="save">保存草稿</button><button id="submit" class="primary">保存并送审</button></div>' : ''}
    ${
      state === 'remix_pending_review' || review
        ? `<div class="stack divider">${field('note', '审阅意见（退回时必填）', '', 2)}<div class="flex">
      <button id="reject">退回修改</button><button id="approve" class="primary">${review ? '确认成片与文案' : '通过脚本 · 进入制作'}</button></div></div>`
        : ''
    }
    ${approved ? '<p class="accent">已确认交付，发布由你操作。</p>' : ''}
    ${
      ready
        ? `<div class="divider stack">
      ${
        p.puff
          ? `<div class="flex">${copyBtn('frame', '首帧提示词')}${copyBtn('promptzh', p.mode === 'dub' ? '底片提示词' : '中文提示词')}${p.mode === 'sync' ? copyBtn('prompten', '英文提示词') : ''}
      </div>
      <small>本地导入模式，使用已有原片。网页创作间可直接生成。</small>`
          : ''
      }
      ${langs.map((lang) => `<label class="field">${p.mode === 'dub' ? '无字底片' : lang === 'zh' ? '中文原片' : '英文原片'} MP4　${data.raw.includes(lang) ? '✓ 已导入' : ''}<input id="raw${lang}" type="file" accept="video/mp4"></label>${data.raw.includes(lang) ? `<video style="max-height:160px" controls preload="metadata" src="/${path}/raw/${lang}.mp4"></video>` : ''}`).join('')}
      ${
        p.mode === 'sync'
          ? info.daily
              .filter((d) => d.raw)
              .map((d) => `<button class="small" id="import${d.id}">使用 ${d.id} 日更的双语原片</button>`)
              .join('')
          : ''
      }
      ${p.mode === 'dub' && !info.mcode ? '<p class="warn">未检测到 MiniMax CLI</p>' : ''}
      <div class="flex"><button id="revise">返回改稿</button><button id="build" class="primary">${p.puff ? '生成双语成片' : '生成成片'}</button></div>
      <div id="log" hidden><pre></pre></div></div>`
        : ''
    }
    </div>
    ${
      data.qa
        ? `<div class="panel stack"><div class="spread"><h2>发布包</h2><a download class="btn small" href="/${path}/out/cover-3x4.jpg">3:4 封面</a></div>
    ${data.copy.map((c) => `<details ${p.puff || c.name.startsWith(p.platform) ? 'open' : ''}><summary>${h(c.name)}</summary><p class="hint">${h(c.text)}</p><p class="warn">${h(c.warnings.join('\n'))}</p>${copyBtn('copy' + c.id, '复制文案')}</details>`).join('')}</div>`
        : ''
    }
    ${path ? `<a class="sub" href="/studio/#${path}">打开制作工具，记录发布与复盘 ↗</a>` : ''}</div></div>`;
  if (!data.qa) {
    capture(p);
    for (const input of main.querySelectorAll(
      '.stage > .panel input,.stage > .panel textarea,.stage > .panel select',
    )) {
      input.disabled = !editing;
      input.oninput = () => capture(p);
    }
    if (editing) {
      const change = (fn) => {
        capture(p);
        fn();
        work(data, path);
      };
      bind('add', () =>
        change(() =>
          p.shots.push({ speaker: p.puff ? '泡芙' : '旁白', zh: '', en: '', visual: '', duration: 2 }),
        ),
      );
      p.shots.forEach((s, i) => {
        for (const [action, delta] of [
          ['up', -1],
          ['down', 1],
        ])
          bind(action + i, () =>
            change(() => {
              if (p.shots[i + delta]) [p.shots[i], p.shots[i + delta]] = [p.shots[i + delta], s];
            }),
          );
        bind('del' + i, () => change(() => p.shots.splice(i, 1)));
      });
      for (const id of ['submit', 'save'])
        bind(id, async () => {
          capture(p);
          const result = await api('creator/save', { path, plan: p, submit: id === 'submit' });
          draftPlan = null;
          if (path) await route();
          else location.hash = 'project/' + result.path;
          toast(id === 'save' ? '草稿已保存' : '脚本已送审');
        });
    }
  } else {
    for (const c of data.copy) bind('copy' + c.id, () => copyText(c.text));
    for (const lang of Object.keys(data.qa))
      bind('vision' + lang, async (btn) => {
        const result = $('#critique' + lang);
        result.textContent = '正在检查画面…';
        try {
          result.textContent = (await send('vision', { lang })).response;
        } catch (e) {
          result.textContent = e.message;
        }
      });
  }
  for (const action of ['approve', 'reject'])
    bind(action, async () => {
      const heard = ['zh', 'en'].filter((lang) => $('#heard' + lang)?.checked);
      await api('gate', {
        ...base,
        action: action + (review ? '-b' : '-a'),
        clicked: true,
        note: $('#note').value,
        heard,
      });
      await route();
    });
  bind('revise', async () => {
    await send('revise');
    await route();
  });
  bind('frame', () => copyText(promptFor(p, 'frame')));
  for (const lang of langs) {
    bind('prompt' + lang, () => copyText(promptFor(p, lang)));
    const input = $('#raw' + lang);
    if (input)
      input.onchange = async () => {
        if (!input.files.length) return;
        input.disabled = true;
        try {
          const r = await fetch('/api/creator/upload?' + new URLSearchParams({ ...base, lang }), {
            method: 'POST',
            body: input.files[0],
          });
          if (!r.ok) throw new Error((await r.json()).error);
          await route();
        } catch (e) {
          toast(e.message);
          input.disabled = false;
          input.value = '';
        }
      };
  }
  for (const day of info.daily)
    bind('import' + day.id, async () => {
      if (confirm('使用本地 ' + day.id + ' 的两条原片，替换本项目已导入的原片？请先确认台词和日期匹配。')) {
        await send('daily', { day: day.id });
        await route();
      }
    });
  bind('build', async () => {
    if (langs.some((l) => !data.raw.includes(l))) throw new Error('请先导入所需原片');
    if (p.mode === 'dub' && !confirm('将向 MiniMax 提交双语台词并使用配音额度，继续制作？')) return;
    const job = await api('jobs', {
      path,
      task: 'build',
      args: { confirmVoice: p.mode === 'dub', revision: p.revision },
    });
    monitor(job.id);
  });
}
async function copyText(text) {
  await navigator.clipboard.writeText(text);
  toast('已复制');
}
function monitor(id) {
  const log = $('#log'),
    button = $('#build');
  if (!log) return;
  log.hidden = false;
  button.dataset.busy = 'yes';
  button.textContent = '正在制作…';
  button.disabled = true;
  const listener = new EventSource('/api/jobs/' + id + '/log');
  const out = log.querySelector('pre');
  listener.onmessage = (e) => {
    if (!log.isConnected) return listener.close();
    const msg = JSON.parse(e.data);
    if (msg.line) {
      out.textContent += msg.line + '\n';
      out.scrollTop = out.scrollHeight;
    }
    if (msg.end) {
      listener.close();
      if (msg.end === 'done') route();
      else {
        delete button.dataset.busy;
        button.disabled = false;
        button.textContent = '重新制作';
        toast('未能出片，请查看任务日志');
      }
    }
  };
  listener.onerror = () => {
    listener.close();
    toast('任务连接中断，请刷新查看进度');
  };
}
async function route() {
  const id = ++runId,
    hash = location.hash.slice(1);
  $('#desk').classList.toggle('active', hash !== 'library');
  $('#library').classList.toggle('active', hash === 'library');
  try {
    const list = await api('projects');
    if (id !== runId) return;
    projects = list.filter((p) => p.kind === 'film').sort((a, b) => b.updated - a.updated);
    window.scrollTo(0, 0);
    if (/^(films|templates)\//.test(hash)) {
      const p = list.find((p) => p.path === hash);
      if (p) return location.replace(p.creator ? '#project/' + hash : '/studio/#' + hash);
    }
    if (hash.startsWith('project/')) {
      const path = hash.slice(8);
      if (!projects.some((p) => p.path === path && p.creator)) throw new Error('项目不存在');
      const [data, jobs] = await Promise.all([api('creator/project?path=' + path), api('jobs')]);
      if (id !== runId) return;
      work(data, path);
      const job = jobs.find((j) => j.path === path && j.status === 'running');
      if (job) monitor(job.id);
    } else if (hash === 'draft' && draftPlan) work({ plan: draftPlan }, '');
    else home(hash === 'library');
  } catch (e) {
    toast(e.message);
    home();
  }
}
window.onhashchange = route;
const discovery = api('creator/info')
  .then((result) => {
    info = result;
    $('#gateway').textContent = result.available ? 'Magpie · ' + result.model : '手动模式';
    $('#gateway').classList.toggle('live', result.available);
  })
  .catch(() => ($('#gateway').textContent = '手动模式'));
await discovery;
await route();
