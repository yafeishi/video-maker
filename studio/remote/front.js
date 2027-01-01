import { logoutEdits } from './editor-tools.js';
import { state, item, page, $, toast, modal, app, h, action, time } from './ui.js';
import { meter, list, home } from './home.js';
import { isGrok, pool } from './parameters.js';
import { accountLinks, detail } from './review.js';
import { admin } from './admin.js';
import { track } from './editor.js';
import { bindInteractions } from './interactions.js';
import { bindClicks } from './clicks.js';
import { bindForms } from './forms.js';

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
    state.opsSeed = null;
    state.refNotes = '';
    state.reviewExpanded = false;
    state.topic = state.frame = state.upload = '';
    state.data = null;
    render();
    if (url === 'data') return null;
  }
  if (!r.ok) throw Error(result.error || '请稍后再试');
  return result;
}
async function update(force = false) {
  if (state.loading && !force) return;
  state.loading = true;
  try {
    const previous = state.data,
      was =
        item()?.pending ||
        item()?.error ||
        (item()?.review && item()?.testId && state.data.items.find((x) => x.id === item().testId)?.pending),
      hash = page(),
      d = await api('data');
    if (!d) return;
    state.data = d;
    state.lastUpdate = Date.now();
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
      if (state.mode === 'image' && !isGrok(state.settings.image)) {
        const q = d.quota.find((x) => x.name === pool(state.settings.image)),
          button = $('.composer .primary');
        button.disabled = !!(q.limit && q.used + q.pending + state.settings.image.count > q.limit);
        $('.bottom small').textContent = button.disabled
          ? '本轮额度不足'
          : '今日已用 ' + q.today + ' 张 · 每日免费 ' + (q.limit ?? '—') + ' 张';
      }
    }
  } catch (e) {
    toast(e.message);
  } finally {
    state.loading = false;
  }
}
function render() {
  const who = $('#who'),
    nav = $('#nav');
  if (!state.data) {
    who.textContent = '';
    nav.textContent = '';
    modal.close();
    app.innerHTML = `<section class="login"><img src="/sample.jpg" alt="绿场记板与瓷白小狗"><form class="stack" data-op="login"><span class="eyebrow">VIDEO MAKER　/　创作间</span><h1>从一个想法开始</h1><p class="sub">创作图片和短片，审片后直接发布。</p><label class="field">个人登录码<input type="password" name="code" autocomplete="current-password" placeholder="输入管理员分配的登录码" required></label><button class="primary">进入工作台 →</button></form></section>`;
    return;
  }
  const user = state.data.me,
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
  if (hash === 'accounts') {
    app.innerHTML =
      '<h1>发布账号</h1><div class="stack">' +
      state.data.groups
        .map(
          (g) =>
            '<section class="panel stack"><h2>' +
            h(g.label) +
            '</h2>' +
            (accountLinks(g) || '<small>待管理员绑定</small>') +
            '</section>',
        )
        .join('') +
      '</div>';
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
              state.topic = state.topic ? state.topic.trimEnd() + '，' + term : term;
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
              state.opsSeed = s;
              state.mode = 'puff';
              state.topic = s.idea;
              state.frame = state.upload = '';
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
  if ($('#shots')) track($('#shots').closest('form'));
  if (state.focusTopic && $('#topic')) {
    state.focusTopic = false;
    const el = $('#topic');
    el.focus();
    el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }
}
const handlers = { render, api, update };
const { toggleReviewExpand, openNoteComposer } = bindInteractions(handlers);
bindClicks({ ...handlers, toggleReviewExpand, openNoteComposer });
bindForms(handlers);
window.addEventListener('hashchange', () => {
  state.reviewExpanded = false;
  state.lastReviewTrack = '';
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
  state.data = JSON.parse(initial.textContent);
  initial.remove();
  state.lastUpdate = Date.now();
  render();
} else await update(true);
setInterval(() => {
  if (
    state.data &&
    !document.hidden &&
    !state.submitting &&
    !modal.open &&
    (item()?.pending ||
      item()?.error ||
      (item()?.review && item()?.testId && state.data.items.find((x) => x.id === item().testId)?.pending) ||
      !page() ||
      page() === 'library') &&
    (state.data.items.some((i) => i.pending) || Date.now() - state.lastUpdate > 55000)
  )
    update();
}, 5000);
